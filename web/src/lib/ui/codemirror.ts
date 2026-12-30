import { m } from '../paraglide/messages';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Prec, StateEffect, StateField, type ChangeSpec, type Extension } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, WidgetType, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { debugLive } from '../debugger.svelte';
import { searching } from './search';
import type { Diagnostic } from '../runtime/runtime';

/** What the editor does for the files with code of a project, and not for others. */
export interface CodeLanguage {
	extension: string;
	/** Can be switched off by the user. */
	extras: Extension;
	help(path: string): Extension;
	/** What makes the code tidy. */
	format(text: string): ChangeSpec[] | Promise<ChangeSpec[]>;
	/** Runs the program, by a key in the editor. */
	run?: () => void;
}

/** What is wrong, as the editor shows it. */
export interface Mark extends Pick<Diagnostic, 'kind' | 'line' | 'start' | 'end' | 'message'> {
	/** Only underlined, with the message on pointing at it: the user is still typing. */
	quiet?: boolean;
}

const syntaxOf = (path: string): Extension | null => (path.endsWith('.java') ? java() : path.endsWith('.py') ? python() : null);

export interface Editor {
	show(text: Y.Text, undo: Y.UndoManager, path: string, label: string): void;
	hide(): void;
	/** Shows compiler messages below their lines. */
	mark(diagnostics: Mark[]): void;
	goTo(line: number, column?: number): void;
	/** Shows which line of a file is about to run, and those that wait for it to be done. Also if the file is shown only later. */
	showStep(step: Step | null): void;
	/** Red points next to these lines. */
	showBreakpoints(lines: number[]): void;
	/** Whether what is in the same braces has a colour. */
	colorScopes(on: boolean): void;
	/** Shows the code in another size, with the same line at the top. */
	zoom(percent: number): void;
	/** Formats the code, as one step to undo. */
	format(): void;
	destroy(): void;
}

export interface Step {
	path: string;
	now: number | null;
	waiting: number[];
}

const highlighting = HighlightStyle.define([
	{ tag: [tags.keyword, tags.modifier, tags.bool, tags.null, tags.self], color: 'var(--keyword)' },
	{ tag: [tags.string, tags.character], color: 'var(--string)' },
	{ tag: [tags.typeName, tags.className, tags.annotation, tags.meta], color: 'var(--type)' },
	{ tag: tags.comment, color: 'var(--comment)' },
	{ tag: tags.number, color: 'var(--number)' },
	{ tag: [tags.definition(tags.typeName), tags.definition(tags.className)], color: 'var(--type)', fontWeight: '600' }
]);

const look = EditorView.theme({
	'&': { backgroundColor: 'var(--surface)', color: 'var(--ink)', fontSize: 'calc(16px * var(--zoom, 1))' },
	'&.cm-focused': { outline: 'none' },
	'.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55' },
	'.cm-content': { padding: '12px 0', caretColor: 'var(--ink)' },
	'.cm-line': { padding: '0 16px 0 4px' },
	'.cm-gutters': { backgroundColor: 'var(--surface)', color: 'var(--muted)', border: '0' },
	'.cm-lineNumbers .cm-gutterElement': { minWidth: '44px', padding: '0 14px 0 8px' },
	'.cm-breakpoints': { width: '20px', cursor: 'pointer' },
	'.cm-breakpoints .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'flex-end' },
	'.cm-breakpoints .cm-gutterElement::before': { content: '""', width: '12px', height: '12px', borderRadius: '50%' },
	'.cm-breakpoints .cm-gutterElement:hover::before': { backgroundColor: 'color-mix(in srgb, var(--breakpoint) 35%, transparent)' },
	'.cm-breakpoints .cm-breakpoint::before, .cm-breakpoints .cm-breakpoint:hover::before': { backgroundColor: 'var(--breakpoint)' },
	'.cm-breakpoints + .cm-lineNumbers': { cursor: 'pointer' },
	'.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--hover) 60%, transparent)' },
	'.cm-cursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
	'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { background: 'var(--selection) !important' },
	'.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--selection)', color: 'inherit' },
	'.cm-error-line': { backgroundColor: 'var(--error-bg)' },
	'.cm-step-now': { backgroundColor: 'var(--step)', boxShadow: 'inset 3px 0 var(--step-line)' },
	'.cm-step-waiting': { boxShadow: 'inset 3px 0 var(--strong)' },
	'.cm-error-place': { textDecoration: 'underline wavy var(--error)', textUnderlineOffset: '4px' },
	'.cm-message': { padding: '6px 16px 8px 4px', backgroundColor: 'var(--error-bg)', color: 'var(--error)', fontFamily: 'var(--sans)', fontWeight: '600', whiteSpace: 'pre-wrap' },
	'.cm-tooltip': { border: '1px solid var(--strong)', borderRadius: '12px', backgroundColor: 'var(--surface)', color: 'var(--ink)', boxShadow: 'var(--shadow-high)', overflow: 'hidden' },
	'.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: '290px', maxWidth: 'min(560px, 92vw)', fontFamily: 'var(--mono)', fontSize: '15px' },
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'baseline', gap: '14px', padding: '5px 12px', lineHeight: '1.4' },
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--selection)', color: 'var(--ink)' },
	'.cm-completionLabel': { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis' },
	'.cm-completionMatchedText': { color: 'var(--accent)', fontWeight: '700', textDecoration: 'none' },
	'.cm-completionDetail': { margin: '0', color: 'var(--muted)', fontStyle: 'normal', fontSize: '14px' },
	'.cm-deprecated .cm-completionLabel': { textDecoration: 'line-through' },
	'.cm-tooltip.cm-completionInfo': { maxWidth: '340px', padding: '10px 14px', fontFamily: 'var(--sans)', fontSize: '15px', lineHeight: '1.45', whiteSpace: 'pre-wrap' },
	'.cm-call-hint': { maxWidth: 'min(640px, 92vw)', padding: '6px 12px', fontFamily: 'var(--mono)', fontSize: '15px', lineHeight: '1.5' },
	'.cm-call-hint strong': { color: 'var(--accent)' },
	'.cm-call-hint .doc': { color: 'var(--muted)', fontFamily: 'var(--sans)' },
	// The cursors of others, with their names.
	'.cm-ySelectionInfo': { top: '-1.45em', padding: '0 6px', borderRadius: '6px 6px 6px 0', opacity: 1, fontFamily: 'var(--sans)', fontSize: '12px', fontWeight: 600, lineHeight: '1.45' },
	'.cm-line:first-child .cm-ySelectionInfo': { top: '1.55em', borderRadius: '0 6px 6px 6px' },
	'.cm-ySelectionCaretDot': { display: 'none' },
	'.cm-message.warning': { backgroundColor: 'var(--hover)', color: 'var(--muted)' }
});

class Message extends WidgetType {
	constructor(
		readonly text: string,
		readonly kind: Diagnostic['kind']
	) {
		super();
	}
	eq(other: Message) {
		return other.text === this.text && other.kind === this.kind;
	}
	toDOM() {
		const element = document.createElement('div');
		element.className = 'cm-message' + (this.kind === 'error' ? '' : ' warning');
		element.textContent = this.text;
		return element;
	}
}

const setMarks = StateEffect.define<Mark[]>();
const marks = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(decorations, transaction) {
		// Marks in a line that is edited go; the others move along.
		decorations = decorations.map(transaction.changes);
		if (transaction.docChanged) {
			transaction.changes.iterChangedRanges((_, __, from, to) => {
				const start = transaction.state.doc.lineAt(from).from;
				const end = transaction.state.doc.lineAt(to).to;
				decorations = decorations.update({ filter: (a, b) => b < start || a > end });
			});
		}
		for (const effect of transaction.effects) if (effect.is(setMarks)) decorations = build(transaction.state, effect.value);
		return decorations;
	},
	provide: (field) => EditorView.decorations.from(field)
});

const setStep = StateEffect.define<Omit<Step, 'path'>>();
const stepped = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(decorations, transaction) {
		// Gone together with the change: Firefox loses what is being inserted if the lines are drawn again right after.
		if (transaction.docChanged) decorations = Decoration.none;
		for (const effect of transaction.effects) {
			if (!effect.is(setStep)) continue;
			const { doc } = transaction.state;
			const { now, waiting } = effect.value;
			const lines = new Map<number, string>(waiting.map((line) => [line, 'cm-step-waiting']));
			if (now !== null) lines.set(now, 'cm-step-now');
			decorations = Decoration.set(
				[...lines].filter(([line]) => line >= 1 && line <= doc.lines).map(([line, name]) => Decoration.line({ class: name }).range(doc.line(line).from)),
				true
			);
		}
		return decorations;
	},
	provide: (field) => EditorView.decorations.from(field)
});

const setBreakpoints = StateEffect.define<number[]>();
const breakpoints = StateField.define<number[]>({
	create: () => [],
	update(lines, transaction) {
		for (const effect of transaction.effects) if (effect.is(setBreakpoints)) lines = effect.value;
		return lines;
	}
});
const point = new (class extends GutterMarker {
	elementClass = 'cm-breakpoint';
})();

/** The points, and what sets them: a click next to the line or on its number, or F9. */
function breakpointGutter(toggle: (line: number) => void): Extension {
	const mousedown = (view: EditorView, { from }: { from: number }, event: Event) => {
		if ((event as MouseEvent).button !== 0) return false;
		toggle(view.state.doc.lineAt(from).number);
		return true;
	};
	/** Says what a point does, or would do. */
	const mousemove = (view: EditorView, { from }: { from: number }, event: Event) => {
		const element = (event.target as HTMLElement).closest<HTMLElement>('.cm-gutterElement');
		if (!element) return false;
		const isSet = view.state.field(breakpoints).includes(view.state.doc.lineAt(from).number);
		const title = isSet ? (debugLive.on ? m.breakpoint_live() : m.breakpoint_whole()) : m.breakpoint_add();
		if (element.title !== title) element.title = title;
		return false;
	};
	return [
		breakpoints,
		gutter({
			class: 'cm-breakpoints',
			renderEmptyElements: true,
			lineMarker: (view, { from }) => (view.state.field(breakpoints).includes(view.state.doc.lineAt(from).number) ? point : null),
			lineMarkerChange: (update) => update.startState.field(breakpoints) !== update.state.field(breakpoints),
			domEventHandlers: { mousedown, mousemove }
		}),
		lineNumbers({ domEventHandlers: { mousedown, mousemove } }),
		keymap.of([{ key: 'F9', run: (view) => (toggle(view.state.doc.lineAt(view.state.selection.main.head).number), true) }])
	];
}

function build(state: EditorState, diagnostics: Mark[]): DecorationSet {
	const length = state.doc.length;
	const ranges = diagnostics
		.filter((d) => d.kind !== 'note' && d.line >= 1 && d.line <= state.doc.lines)
		.flatMap((d) => {
			const line = state.doc.line(d.line);
			if (d.quiet) {
				const from = Math.min(Math.max(d.start, line.from), Math.max(line.from, line.to - 1));
				const to = Math.min(Math.max(d.end, from + 1), line.to);
				return to > from ? [Decoration.mark({ class: 'cm-error-place', attributes: { title: d.message } }).range(from, to)] : [];
			}
			const result = [Decoration.widget({ widget: new Message(d.message, d.kind), block: true, side: 1 }).range(line.to)];
			if (d.kind === 'error') {
				result.push(Decoration.line({ class: 'cm-error-line' }).range(line.from));
				const from = Math.min(Math.max(d.start, 0), length);
				const to = Math.min(Math.max(d.end, from), line.to);
				if (to > from) result.push(Decoration.mark({ class: 'cm-error-place' }).range(from, to));
			}
			return result;
		});
	return Decoration.set(ranges, true);
}

/** Code to look at, for the comparison of two versions. */
export function readOnly(label: string, path = ''): Extension {
	return [
		lineNumbers(),
		highlightSpecialChars(),
		EditorState.phrases.of({ '$ unchanged lines': m.history_unchanged() }),
		EditorState.tabSize.of(4),
		EditorState.readOnly.of(true),
		EditorView.editable.of(false),
		EditorView.lineWrapping,
		EditorView.contentAttributes.of({ 'aria-label': label }),
		syntaxHighlighting(highlighting),
		syntaxOf(path) ?? java(),
		look
	];
}

export function createEditor(parent: HTMLElement, { compile, language, awareness, fixed, toggleBreakpoint }: { compile: () => void; language: CodeLanguage; awareness?: Awareness; /** Whether it can only be looked at. */ fixed?: boolean; toggleBreakpoint: (line: number) => void }): Editor {
	const view = new EditorView({ parent });
	const scopes = new Compartment();
	let colored = false;
	const places = new WeakMap<Y.Text, { anchor: number; top: number }>();
	let current: { text: Y.Text; undo: Y.UndoManager; path: string; isCode: boolean } | null = null;
	let step: Step | null = null;

	function drawStep() {
		if (!current) return;
		const { now, waiting } = step?.path === current.path ? step : { now: null, waiting: [] };
		const { doc } = view.state;
		const scroll = now !== null && now <= doc.lines ? [EditorView.scrollIntoView(doc.line(now).from, { y: 'nearest', yMargin: 60 })] : [];
		view.dispatch({ effects: [setStep.of({ now, waiting }), ...scroll] });
	}

	const base: Extension = [
		highlightActiveLineGutter(),
		highlightSpecialChars(),
		drawSelection(),
		EditorState.allowMultipleSelections.of(true),
		indentOnInput(),
		indentUnit.of('    '),
		EditorState.tabSize.of(4),
		bracketMatching(),
		closeBrackets(),
		highlightActiveLine(),
		highlightSelectionMatches(),
		searching(),
		syntaxHighlighting(highlighting),
		look,
		marks,
		stepped,
		// With the keyboard, one can still select and copy.
		fixed ? [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0' })] : [],
		language.run ? Prec.high(keymap.of([{ key: 'Mod-Enter', run: () => (language.run!(), true) }])) : [],
		keymap.of([
			{ key: 'Mod-s', run: () => (compile(), true), preventDefault: true },
			...closeBracketsKeymap,
			...yUndoManagerKeymap,
			...defaultKeymap,
			...searchKeymap,
			indentWithTab
		])
	];

	function remember() {
		if (current) places.set(current.text, { anchor: view.state.selection.main.anchor, top: view.scrollDOM.scrollTop });
	}

	return {
		show(text, undo, path, label) {
			if (text === current?.text) return;
			remember();
			current = { text, undo, path, isCode: path.endsWith(language.extension) };
			const place = places.get(text);
			const doc = text.toString();
			view.setState(
				EditorState.create({
					doc,
					selection: { anchor: Math.min(place?.anchor ?? 0, doc.length) },
					extensions: [current.isCode ? breakpointGutter(toggleBreakpoint) : lineNumbers(), base, syntaxOf(path) ?? EditorView.lineWrapping, current.isCode ? [fixed ? [] : language.help(path), scopes.of(colored ? language.extras : [])] : [], yCollab(text, awareness ?? null, { undoManager: undo }), EditorView.contentAttributes.of({ 'aria-label': label })]
				})
			);
			view.scrollDOM.scrollTop = place?.top ?? 0;
			if (step) drawStep();
		},
		hide() {
			remember();
			current = null;
		},
		mark(diagnostics) {
			view.dispatch({ effects: setMarks.of(diagnostics) });
		},
		goTo(lineNumber, column = 1) {
			const line = view.state.doc.line(Math.min(Math.max(1, lineNumber), view.state.doc.lines));
			const anchor = Math.min(line.from + Math.max(0, column - 1), line.to);
			view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
			view.focus();
		},
		showStep(next) {
			if (!step && !next) return;
			step = next;
			if (next || view.state.field(stepped).size) drawStep();
		},
		showBreakpoints(lines) {
			const shown = view.state.field(breakpoints, false);
			if (shown && shown.join() !== lines.join()) view.dispatch({ effects: setBreakpoints.of(lines) });
		},
		zoom(percent) {
			const value = String(percent / 100);
			if (view.dom.style.getPropertyValue('--zoom') === value) return;
			const top = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from;
			const scrolled = view.scrollDOM.scrollTop > 0;
			view.dom.style.setProperty('--zoom', value);
			// The editor does not notice every other size of its letters: not one that it had
			// before, and none if all lines fit in. Beginning anew, it measures them.
			view.setState(view.state);
			if (scrolled) view.dispatch({ effects: EditorView.scrollIntoView(top, { y: 'start', yMargin: 0 }) });
		},
		colorScopes(on) {
			colored = on;
			view.dispatch({ effects: scopes.reconfigure(on ? language.extras : []) });
		},
		format() {
			if (!current?.isCode || fixed) return;
			const { undo } = current;
			const { doc } = view.state;
			const apply = (changes: ChangeSpec[]) => {
				// Something may have been typed meanwhile.
				if (changes.length === 0 || view.state.doc !== doc) return;
				undo.stopCapturing();
				view.dispatch({ changes, userEvent: 'format' });
				undo.stopCapturing();
			};
			const changes = language.format(doc.toString());
			// Not later if it need not be.
			if (changes instanceof Promise) void changes.then(apply);
			else apply(changes);
		},
		destroy: () => view.destroy()
	};
}
