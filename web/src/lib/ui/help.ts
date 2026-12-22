// Suggestions while typing, and the parameters of the call one is in.

import { acceptCompletion, autocompletion, closeCompletion, completionKeymap, completionStatus, pickedCompletion, selectedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, showTooltip, ViewPlugin, type Tooltip, type ViewUpdate } from '@codemirror/view';
import { importFor, matching, packageParts, parameterText, plainDoc, suggestions, type Suggestion } from '../java/completion';
import type { CallHint, Completions } from '../runtime/runtime';

export interface Help {
	completions(path: string, text: string, offset: number): Promise<Completions | null>;
	callHint(path: string, text: string, offset: number): Promise<CallHint | null>;
}

const WORD = /[\p{L}\p{N}_$]*$/u;
const inText = (state: EditorState, pos: number) => /Comment|String|Character|TextBlock/.test(syntaxTree(state).resolveInner(pos, -1).name);

export function help(path: string, { completions, callHint }: Help): Extension {
	return [
		autocompletion({
			override: [(context) => complete(context, path, completions)],
			defaultKeymap: false,
			icons: false,
			optionClass: (completion) => ((completion as Option).suggestion?.deprecated ? 'cm-deprecated' : '')
		}),
		Prec.highest(
			keymap.of([
				{ key: 'Enter', run: enter },
				{ key: 'Tab', run: acceptCompletion },
				...completionKeymap.filter(({ key }) => key !== 'Enter')
			])
		),
		hints(path, callHint)
	];
}

interface Option extends Completion {
	suggestion?: Suggestion;
}

/** Enter takes the suggestion, but is a new line where the word is complete. */
function enter(view: EditorView): boolean {
	const option = selectedCompletion(view.state) as Option | null;
	if (!option) return false;
	const { head } = view.state.selection.main;
	const word = WORD.exec(view.state.sliceDoc(Math.max(0, head - 200), head))![0];
	if (word === option.label && !option.suggestion?.call && !option.suggestion?.from) {
		closeCompletion(view);
		return false;
	}
	return acceptCompletion(view);
}

async function complete(context: CompletionContext, path: string, ask: Help['completions']): Promise<CompletionResult | null> {
	const { state, pos, explicit } = context;
	if (inText(state, pos)) return null;
	const line = state.doc.lineAt(pos);
	const before = line.text.slice(0, pos - line.from);
	const word = WORD.exec(before)![0];
	const lead = before.slice(0, before.length - word.length);
	if (/^\p{N}/u.test(word) || /(^|[^\p{L}\p{N}_$])\p{N}+\.$/u.test(lead)) return null; // a number
	if (!explicit && !word && !/(\.|::|@|\bnew |\bimport )$/.test(lead)) return null;

	const text = state.doc.toString();
	const answer = await ask(path, text, pos);
	if (!answer || context.aborted) return null;
	const own = /^\s*package\s+([\w.]+)/m.exec(text)?.[1] ?? '';
	const all = suggestions(answer, own);
	const imported = /^\s*import\s+((?:\w+\.)+)$/.exec(lead);
	if (imported) for (const name of packageParts(imported[1])) all.push({ name, label: name, detail: '', boost: -10 });
	return result(all, answer.start, state.sliceDoc(answer.start, pos));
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
		suggestion
	};
}

function insert(view: EditorView, completion: Completion, { name, call, from: origin }: Suggestion, from: number, to: number) {
	const { state } = view;
	// The rest of a word the cursor is in goes too.
	to += /^[\p{L}\p{N}_$]*/u.exec(state.sliceDoc(to, Math.min(to + 200, state.doc.length)))![0].length;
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

// ---- the parameters of a call ----

const setHint = StateEffect.define<{ hint: CallHint; at: number } | null>();
const hintField = StateField.define<{ hint: CallHint; at: number } | null>({
	create: () => null,
	update(value, transaction) {
		if (value && transaction.docChanged) value = { ...value, at: transaction.changes.mapPos(value.at) };
		for (const effect of transaction.effects) if (effect.is(setHint)) value = effect.value;
		return value;
	},
	provide: (field) => showTooltip.from(field, (value) => value && tooltip(value.hint, value.at))
});

function tooltip(hint: CallHint, at: number): Tooltip {
	return {
		pos: at,
		above: true,
		create() {
			const dom = document.createElement('div');
			dom.className = 'cm-call-hint';
			dom.setAttribute('role', 'status');
			// The signatures that have a parameter at this place come first.
			const fits = (s: CallHint['signatures'][number]) => (s.parameters?.length ?? 0) > hint.active;
			const sorted = [...hint.signatures].sort((a, b) => Number(fits(b)) - Number(fits(a)));
			for (const signature of sorted.slice(0, 6)) {
				const line = document.createElement('div');
				line.append(`${signature.name}(`);
				parameterText(signature).forEach((text, i, all) => {
					const last = i === all.length - 1 && text.includes('...');
					const part = document.createElement(i === hint.active || (last && hint.active > i) ? 'strong' : 'span');
					part.textContent = text;
					line.append(i ? ', ' : '', part);
				});
				line.append(')');
				dom.append(line);
			}
			if (hint.signatures.length === 1 && hint.signatures[0].doc) {
				const doc = document.createElement('div');
				doc.className = 'doc';
				doc.textContent = plainDoc(hint.signatures[0].doc).split('\n')[0];
				dom.append(doc);
			}
			return { dom };
		}
	};
}

function hints(path: string, ask: Help['callHint']): Extension {
	const plugin = ViewPlugin.fromClass(
		class {
			timer: ReturnType<typeof setTimeout> | undefined;
			gone = false;
			constructor(readonly view: EditorView) {}

			update(update: ViewUpdate) {
				if (!update.docChanged && !update.selectionSet) return;
				let opened = false;
				const typed = update.transactions.some((t) => t.isUserEvent('input'));
				if (typed) update.changes.iterChanges((_, __, ___, ____, inserted) => (opened ||= /[(,]/.test(inserted.toString())));
				if (opened || update.state.field(hintField)) this.later();
			}

			later() {
				clearTimeout(this.timer);
				this.timer = setTimeout(() => void this.look(), 60);
			}

			async look() {
				const { state } = this.view;
				const { head } = state.selection.main;
				const hint = await ask(path, state.doc.toString(), head);
				if (this.gone) return;
				// Something was typed meanwhile, which has asked again.
				if (this.view.state.doc !== state.doc || this.view.state.selection.main.head !== head) return;
				const shown = hint?.signatures.some((s) => s.parameters?.length) ? { hint, at: hint.start } : null;
				if (shown || this.view.state.field(hintField)) this.view.dispatch({ effects: setHint.of(shown) });
			}

			destroy() {
				this.gone = true;
				clearTimeout(this.timer);
			}
		}
	);
	return [
		hintField,
		plugin,
		keymap.of([
			{
				key: 'Escape',
				run(view) {
					if (!view.state.field(hintField) || completionStatus(view.state)) return false;
					view.dispatch({ effects: setHint.of(null) });
					return true;
				}
			},
			{ key: 'Mod-Shift-Space', run: (view) => (view.plugin(plugin)?.later(), true) }
		])
	];
}

