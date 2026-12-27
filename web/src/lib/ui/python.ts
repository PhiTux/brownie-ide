// What the editor knows of Python.

import { pickedCompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { diff } from '@codemirror/merge';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { PythonWorkspace } from '../python/workspace.svelte';
import type { CodeLanguage } from './codemirror';
import { help, type Option } from './help';

export const pythonCode = (workspace: PythonWorkspace): CodeLanguage => ({
	extension: '.py',
	extras: [],
	help: (path) =>
		help({
			complete: (context) => complete(context, path, workspace),
			hint: (text, offset) => workspace.helper.hint(path, text, offset)
		}),
	async format(text) {
		const tidy = await workspace.helper.format(text).catch((error) => (console.warn(error), text));
		// Only what differs, so that cursors stay where they are.
		return diff(text, tidy).map(({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: tidy.slice(fromB, toB) }));
	},
	run: () => void workspace.run()
});

const WORD = /[\p{L}\p{N}_]*$/u;

/** In a comment or a string, but not in the code within an f-string. */
function inText(state: EditorState, pos: number): boolean {
	const { name } = syntaxTree(state).resolveInner(pos, -1);
	return /^(Comment|String|FormatString|ContinuedString)$/.test(name);
}

async function complete(context: CompletionContext, path: string, workspace: PythonWorkspace): Promise<CompletionResult | null> {
	const { state, pos, explicit } = context;
	if (inText(state, pos)) return null;
	const line = state.doc.lineAt(pos);
	const before = line.text.slice(0, pos - line.from);
	const word = WORD.exec(before)![0];
	const lead = before.slice(0, before.length - word.length);
	if (/^\p{N}/u.test(word) || /(^|[^\p{L}\p{N}_])\p{N}+\.$/u.test(lead)) return null; // a number
	if (!explicit && !word && !/(\.|\bimport |^\s*from )$/.test(lead)) return null;
	// A name of its own is about to be written.
	if (!explicit && /(\bdef|\bclass|\bfor|\bas|\blambda)\s+$/.test(lead)) return null;

	const text = state.doc.toString();
	const answer = await workspace.helper.complete(path, text, pos);
	if (context.aborted) return null;
	const from = answer?.start ?? pos - word.length;
	const items = answer?.items ?? [];
	// What programs make while they run can't be read from the code, but it is there after a run.
	const known = new Set(items.map(({ name }) => name.replace(/=$/, '')));
	const live = word || /\.$/.test(lead) ? await workspace.names(before) : null;
	if (context.aborted) return null;
	for (const name of live?.names ?? []) if (!known.has(name)) items.push({ name, kind: live!.calls.includes(name) ? 'function' : '' });
	const options = items.map(({ name, kind }): Option => {
		// Not where a function is only named.
		const call = (kind === 'function' || kind === 'class') && !/\b(import|except)\b/.test(lead) && !/@$/.test(lead);
		return {
			label: name,
			detail: KINDS[kind] ?? '',
			boost: name.startsWith('_') ? -50 : kind === 'param' || kind === 'statement' || kind === '' ? 2 : 0,
			more: kind === 'function' && call,
			info: async () => {
				const doc = await workspace.helper.describe(path, text, pos, name);
				if (!doc) return null;
				const element = document.createElement('div');
				element.textContent = doc;
				return element;
			},
			apply: (view, completion, from, to) => insert(view, completion, name, kind === 'function' && call, from, to)
		};
	});
	return options.length ? { from, options, validFor: /^[\p{L}\p{N}_]*$/u } : null;
}

const KINDS: Record<string, string> = { function: 'def', class: 'class', module: 'module' };

function insert(view: EditorView, completion: Option, name: string, call: boolean, from: number, to: number) {
	const { state } = view;
	// The rest of a word the cursor is in goes too.
	to += /^[\p{L}\p{N}_]*/u.exec(state.sliceDoc(to, Math.min(to + 200, state.doc.length)))![0].length;
	const parentheses = call && state.sliceDoc(to, to + 1) !== '(';
	const text = name + (parentheses ? '()' : '');
	view.dispatch({
		changes: { from, to, insert: text },
		selection: { anchor: from + text.length - (parentheses ? 1 : 0) },
		scrollIntoView: true,
		userEvent: 'input.complete',
		annotations: pickedCompletion.of(completion)
	});
}
