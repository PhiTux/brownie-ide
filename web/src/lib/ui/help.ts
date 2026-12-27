// Suggestions while typing, and the parameters of the call one is in.

import { acceptCompletion, autocompletion, closeCompletion, completionKeymap, completionStatus, selectedCompletion, type Completion, type CompletionSource } from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, keymap, showTooltip, ViewPlugin, type Tooltip, type ViewUpdate } from '@codemirror/view';

/** What can be called at the cursor. */
export interface Hint {
	/** Where the parameters begin. */
	start: number;
	/** Which of them one is in. */
	active: number;
	/** open: the last parameter takes all that follow. */
	signatures: { name: string; parameters: string[]; open?: boolean; doc?: string }[];
}

export interface Help {
	complete: CompletionSource;
	/** For the code that the editor has, and a place in it. */
	hint(text: string, offset: number): Promise<Hint | null>;
}

export interface Option extends Completion {
	deprecated?: boolean;
	/** Whether taking it adds more than its name. */
	more?: boolean;
}

const WORD = /[\p{L}\p{N}_$]*$/u;

export function help({ complete, hint }: Help): Extension {
	return [
		autocompletion({
			override: [complete],
			defaultKeymap: false,
			icons: false,
			optionClass: (completion) => ((completion as Option).deprecated ? 'cm-deprecated' : '')
		}),
		Prec.highest(
			keymap.of([
				{ key: 'Enter', run: enter },
				{ key: 'Tab', run: acceptCompletion },
				...completionKeymap.filter(({ key }) => key !== 'Enter')
			])
		),
		hints(hint)
	];
}

/** Enter takes the suggestion, but is a new line where the word is complete. */
function enter(view: EditorView): boolean {
	const option = selectedCompletion(view.state) as Option | null;
	if (!option) return false;
	const { head } = view.state.selection.main;
	const word = WORD.exec(view.state.sliceDoc(Math.max(0, head - 200), head))![0];
	if (word === option.label && !option.more) {
		closeCompletion(view);
		return false;
	}
	return acceptCompletion(view);
}

// ---- the parameters of a call ----

const setHint = StateEffect.define<{ hint: Hint; at: number } | null>();
const hintField = StateField.define<{ hint: Hint; at: number } | null>({
	create: () => null,
	update(value, transaction) {
		if (value && transaction.docChanged) value = { ...value, at: transaction.changes.mapPos(value.at) };
		for (const effect of transaction.effects) if (effect.is(setHint)) value = effect.value;
		return value;
	},
	provide: (field) => showTooltip.from(field, (value) => value && tooltip(value.hint, value.at))
});

function tooltip(hint: Hint, at: number): Tooltip {
	return {
		pos: at,
		above: true,
		create() {
			const dom = document.createElement('div');
			dom.className = 'cm-call-hint';
			dom.setAttribute('role', 'status');
			// The signatures that have a parameter at this place come first.
			const fits = (s: Hint['signatures'][number]) => s.parameters.length > hint.active;
			const sorted = [...hint.signatures].sort((a, b) => Number(fits(b)) - Number(fits(a)));
			for (const signature of sorted.slice(0, 6)) {
				const line = document.createElement('div');
				line.append(`${signature.name}(`);
				signature.parameters.forEach((text, i, all) => {
					const last = i === all.length - 1 && signature.open;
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
				doc.textContent = hint.signatures[0].doc;
				dom.append(doc);
			}
			return { dom };
		}
	};
}

function hints(ask: Help['hint']): Extension {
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
				const hint = await ask(state.doc.toString(), head);
				if (this.gone) return;
				// Something was typed meanwhile, which has asked again.
				if (this.view.state.doc !== state.doc || this.view.state.selection.main.head !== head) return;
				const shown = hint?.signatures.some((s) => s.parameters.length) ? { hint, at: hint.start } : null;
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

