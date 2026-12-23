import { syntaxTree } from '@codemirror/language';
import { countColumn, StateEffect, type EditorState } from '@codemirror/state';
import { EditorView, layer, ViewPlugin, type LayerMarker } from '@codemirror/view';

// Colours what is between braces, somewhat as BlueJ does: a shape for the inside
// of each class, method, loop and choice, one in the other.

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];
type Kind = 'class' | 'method' | 'loop' | 'choice' | 'other';

export interface Scope {
	kind: Kind;
	/** Right after the opening brace, and right before the closing one. */
	from: number;
	to: number;
	/** The closing brace is there. */
	closed: boolean;
	/** How many are around it. */
	depth: number;
}

const BODIES: Record<string, Kind | null> = {
	ClassBody: 'class',
	InterfaceBody: 'class',
	EnumBody: 'class',
	RecordBody: 'class',
	AnnotationTypeBody: 'class',
	ConstructorBody: 'method',
	SwitchBlock: 'choice',
	Block: null
};
/** Of a block, by what it belongs to. */
const BLOCKS: Record<string, Kind> = {
	MethodDeclaration: 'method',
	ConstructorDeclaration: 'method',
	CompactConstructorDeclaration: 'method',
	StaticInitializer: 'method',
	ForStatement: 'loop',
	EnhancedForStatement: 'loop',
	WhileStatement: 'loop',
	DoStatement: 'loop',
	IfStatement: 'choice'
};

/** The scopes that touch a part of the code, outer ones first. */
export function scopesIn(state: EditorState, from: number, to: number): Scope[] {
	const found: Scope[] = [];
	const open: Scope[] = [];
	syntaxTree(state).iterate({
		from,
		to,
		enter(ref) {
			if (!(ref.name in BODIES)) return;
			const node: SyntaxNode = ref.node;
			if (node.firstChild?.name !== '{') return;
			while (open.length && open.at(-1)!.to <= node.from) open.pop();
			const closed = node.lastChild!.name === '}';
			const scope: Scope = { kind: BODIES[node.name] ?? BLOCKS[node.parent?.name ?? ''] ?? 'other', from: node.firstChild.to, to: closed ? node.lastChild!.from : node.to, closed, depth: open.length };
			found.push(scope);
			open.push(scope);
		}
	});
	return found;
}

/** The space before the first letter of the line, in columns. */
function indentAt(state: EditorState, position: number): number {
	const { text } = state.doc.lineAt(position);
	return countColumn(text, state.tabSize, text.length - text.trimStart().length);
}

type Point = [x: number, y: number];
const RADIUS = 5;

/** A closed line through the corners, each of them rounded. */
export function outline(corners: Point[]): string {
	const points = corners.filter(([x, y], i) => {
		const [px, py] = corners.at(i - 1)!;
		return x !== px || y !== py;
	});
	const parts = points.map(([x, y], i) => {
		/** On the way to a neighbour, but not further than half of it. */
		const towards = ([nx, ny]: Point) => {
			const length = Math.hypot(nx - x, ny - y);
			const part = Math.min(RADIUS, length / 2) / length;
			return `${+(x + (nx - x) * part).toFixed(2)} ${+(y + (ny - y) * part).toFixed(2)}`;
		};
		return `${i ? 'L' : 'M'}${towards(points.at(i - 1)!)}Q${x} ${y} ${towards(points[(i + 1) % points.length])}`;
	});
	return `${parts.join('')}Z`;
}

const SVG = 'http://www.w3.org/2000/svg';

class Shape implements LayerMarker {
	constructor(
		readonly kind: Kind,
		readonly top: number,
		readonly width: number,
		readonly height: number,
		readonly path: string
	) {}
	eq(other: Shape) {
		return other.kind === this.kind && other.top === this.top && other.width === this.width && other.height === this.height && other.path === this.path;
	}
	draw() {
		const element = document.createElementNS(SVG, 'svg');
		element.append(document.createElementNS(SVG, 'path'));
		this.#adjust(element);
		return element as Element as HTMLElement;
	}
	update(element: HTMLElement) {
		this.#adjust(element);
		return true;
	}
	#adjust(element: Element) {
		element.setAttribute('class', `cm-scope cm-scope-${this.kind}`);
		element.setAttribute('style', `top: ${this.top}px`);
		element.setAttribute('width', String(this.width));
		element.setAttribute('height', String(this.height));
		element.firstElementChild!.setAttribute('d', this.path);
	}
}

/** As the lines have it, see the look of the editor. */
const PADDING = 4;
const INSET = 6;
/** How far a shape begins before its closing brace, in columns. */
const BEFORE = 2;

/** From right after the opening brace to right before the closing one. */
function shapes(view: EditorView): Shape[] {
	const { state, scrollDOM, contentDOM } = view;
	const { doc } = state;
	const outer = scrollDOM.getBoundingClientRect();
	const content = contentDOM.getBoundingClientRect();
	const x = content.left - outer.left + scrollDOM.scrollLeft;
	const y = view.documentTop - outer.top + scrollDOM.scrollTop;
	const column = (count: number) => x + PADDING + count * view.defaultCharacterWidth;
	const row = view.defaultLineHeight;
	/** Where a place is, and the top of its row, as long lines have several. Not known exactly if it is not on the screen. */
	const at = (position: number) => {
		const block = view.lineBlockAt(position);
		const place = view.coordsAtPos(position);
		if (place) return { x: place.left - outer.left + scrollDOM.scrollLeft, top: block.top + Math.max(0, Math.floor(((place.top + place.bottom) / 2 - view.documentTop - block.top) / row)) * row };
		const line = doc.lineAt(position);
		return { x: column(countColumn(line.text, state.tabSize, position - line.from)), top: block.top };
	};
	const result: Shape[] = [];
	for (const { kind, from, to, closed, depth } of scopesIn(state, view.viewport.from, view.viewport.to)) {
		const start = at(from);
		const end = at(to);
		const right = x + content.width - INSET * (depth + 1);
		if (!closed) end.x = right;
		const [above, below] = [start.top + row, end.top + row];
		const add = (...paths: Point[][]) => {
			// The line is one pixel wide, half of it on each side.
			const path = paths.filter((points) => points.length).map((points) => outline(points.map(([px, py]) => [Math.round(px) + 0.5, Math.round(py - start.top) + (py > start.top ? -0.5 : 0.5)])));
			if (path.length) result.push(new Shape(kind, y + start.top, Math.ceil(right) + 1, below - start.top, path.join('')));
		};
		const box = (left: number, right: number, top: number): Point[] => (right - left > 1 ? [[left, top], [right, top], [right, top + row], [left, top + row]] : []);
		if (end.top <= start.top) {
			add(box(start.x, end.x, start.top));
			continue;
		}
		const left = Math.max(x, column(indentAt(state, closed ? to : from) - BEFORE));
		// Nothing in between holds the two parts together.
		if (end.top - above < 1) add(box(start.x, right, start.top), box(left, end.x, end.top));
		else {
			const last: Point[] = end.x < right ? [[right, end.top], [end.x, end.top], [end.x, below]] : [[right, below]];
			add([[start.x, start.top], [right, start.top], ...last, [left, below], [left, above], [start.x, above]]);
		}
	}
	return result;
}

/** Letters have another width once their font is there, which the editor doesn't notice. */
const fontLoaded = StateEffect.define();
const fonts = ViewPlugin.define((view) => {
	const loaded = () => view.dispatch({ effects: fontLoaded.of(null) });
	document.fonts.addEventListener('loadingdone', loaded);
	return { destroy: () => document.fonts.removeEventListener('loadingdone', loaded) };
});

/** Has to come after drawSelection, to be behind the selection. */
export const scopeColors = [
	fonts,
	layer({
		above: false,
		class: 'cm-scopes',
		update: (update) => update.docChanged || update.viewportChanged || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(fontLoaded))) || syntaxTree(update.startState) !== syntaxTree(update.state),
		markers: shapes
	}),
	EditorView.baseTheme({
		'.cm-scope': { position: 'absolute', left: '0', stroke: 'var(--scope-line)' },
		'.cm-scope-class': { fill: 'var(--scope-class)' },
		'.cm-scope-method': { fill: 'var(--scope-method)' },
		'.cm-scope-loop': { fill: 'var(--scope-loop)' },
		'.cm-scope-choice': { fill: 'var(--scope-choice)' },
		'.cm-scope-other': { fill: 'var(--scope-other)' }
	})
];
