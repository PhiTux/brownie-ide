// What the editor knows of Java.

import { pickedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { importFor, matching, packageParts, parameterText, plainDoc, suggestions, type Suggestion } from '../java/completion';
import { memberPlace, writeMethod } from '../java/override';
import { format } from '../java/format';
import type { CallHint, Completions } from '../runtime/runtime';
import type { CodeLanguage } from './codemirror';
import { help, type Option } from './help';
import { scopeColors } from './scopes';

/** What the JVM says about a place in the code. */
interface Answers {
	completions(path: string, text: string, offset: number): Promise<Completions | null>;
	callHint(path: string, text: string, offset: number): Promise<CallHint | null>;
	/** Methods that can be written at a place in a class, since a superclass or an interface has them. */
	inherited(path: string, text: string, offset: number): Promise<Suggestion[]>;
}

export const javaCode = (answers: Answers): CodeLanguage => ({
	extension: '.java',
	extras: scopeColors,
	help: (path) =>
		help({
			complete: (context) => complete(context, path, answers),
			async hint(text, offset) {
				const found = await answers.callHint(path, text, offset);
				return found && { ...found, signatures: found.signatures.map((signature) => signatureOf(signature)) };
			}
		}),
	format
});

function signatureOf(signature: CallHint['signatures'][number]) {
	const parameters = parameterText(signature);
	return { name: signature.name, parameters, open: parameters.at(-1)?.includes('...'), doc: signature.doc && plainDoc(signature.doc).split('\n')[0] };
}

const WORD = /[\p{L}\p{N}_$]*$/u;
const inText = (state: EditorState, pos: number) => /Comment|String|Character|TextBlock/.test(syntaxTree(state).resolveInner(pos, -1).name);

async function complete(context: CompletionContext, path: string, { completions, inherited }: Answers): Promise<CompletionResult | null> {
	const { state, pos, explicit } = context;
	if (inText(state, pos)) return null;
	const line = state.doc.lineAt(pos);
	const before = line.text.slice(0, pos - line.from);
	const word = WORD.exec(before)![0];
	const lead = before.slice(0, before.length - word.length);
	if (/^\p{N}/u.test(word) || /(^|[^\p{L}\p{N}_$])\p{N}+\.$/u.test(lead)) return null; // a number
	if (!explicit && !word && !/(\.|::|@|\bnew |\bimport )$/.test(lead)) return null;

	const text = state.doc.toString();
	const answer = await completions(path, text, pos);
	if (!answer || context.aborted) return null;
	const methods = memberPlace(text, pos) ? await inherited(path, text, pos) : [];
	if (context.aborted) return null;
	const own = /^\s*package\s+([\w.]+)/m.exec(text)?.[1] ?? '';
	const all = [...methods, ...suggestions(answer, own)];
	const imported = /^\s*import\s+((?:\w+\.)+)$/.exec(lead);
	if (imported) for (const name of packageParts(imported[1])) all.push({ name, label: name, detail: '', boost: -10 });
	return result(all, pos - word.length, word);
}

/** Also for the letters that follow: they do not need another answer. */
function result(all: Suggestion[], from: number, word: string, asked = word): CompletionResult | null {
	const options = matching(all, word).map(option);
	if (options.length === 0) return null;
	return {
		from,
		options,
		filter: false,
		getMatch(completion) {
			const at = completion.label.toLowerCase().indexOf(word.toLowerCase());
			return word && at >= 0 ? [at, at + word.length] : [];
		},
		update(_, from, to, context) {
			const longer = context.state.sliceDoc(from, to);
			// The answer has only names that contain the word it was asked for.
			return longer.startsWith(asked) && /^[\p{L}\p{N}_$]*$/u.test(longer) ? result(all, from, longer, asked) : null;
		}
	};
}

function option(suggestion: Suggestion): Option {
	const { name, label, detail, doc } = suggestion;
	return {
		label: name,
		displayLabel: label,
		detail,
		info: doc,
		apply: (view, completion, from, to) => insert(view, completion, suggestion, from, to),
		deprecated: suggestion.deprecated,
		more: suggestion.call !== undefined || suggestion.from !== undefined || suggestion.method !== undefined
	};
}

function insert(view: EditorView, completion: Completion, { name, call, from: origin, method }: Suggestion, from: number, to: number) {
	const { state } = view;
	// The rest of a word the cursor is in goes too.
	to += /^[\p{L}\p{N}_$]*/u.exec(state.sliceDoc(to, Math.min(to + 200, state.doc.length)))![0].length;
	const member = method && memberPlace(state.doc.toString(), from);
	if (method && member) {
		const { changes, cursor } = writeMethod(state.doc.toString(), member.start, to, method);
		view.dispatch({ changes, selection: { anchor: cursor }, scrollIntoView: true, userEvent: 'input.complete', annotations: pickedCompletion.of(completion) });
		return;
	}
	const added = origin === undefined ? null : importFor(state.doc.toString(), name, origin);
	const written = added && 'qualified' in added ? added.qualified : name;
	const parentheses = call !== undefined && state.sliceDoc(to, to + 1) !== '(';
	const text = written + (parentheses ? '()' : '');
	const place = added && 'at' in added ? added : null;
	const start = from + (place?.text.length ?? 0);
	view.dispatch({
		changes: [...(place ? [{ from: place.at, insert: place.text }] : []), { from, to, insert: text }],
		selection: { anchor: start + text.length - (parentheses && call === 'arguments' ? 1 : 0) },
		scrollIntoView: true,
		userEvent: 'input.complete',
		annotations: pickedCompletion.of(completion)
	});
}
