// The red points next to the lines, where the debugger begins or waits. They
// belong to the opened project, not to its files, and move along with the code.

import * as Y from 'yjs';
import type { Project } from './project/project';

export class Breakpoints {
	/** By file, in the order of the lines, which begin with 1. */
	lines = $state.raw<ReadonlyMap<string, number[]>>(new Map());
	/** Where these lines begin, also after changes by others. */
	#places = new Map<string, Y.RelativePosition[]>();

	/** onchange: the user has set or removed one. */
	constructor(
		private readonly project: Project,
		private readonly onchange: () => void = () => {}
	) {}

	of(path: string | null): number[] {
		return (path && this.lines.get(path)) || [];
	}

	toggle(path: string, line: number) {
		const lines = this.of(path);
		this.set(path, lines.includes(line) ? lines.filter((other) => other !== line) : [...lines, line]);
		this.onchange();
	}

	set(path: string, lines: number[]) {
		const text = this.project.text(path);
		if (!text) return;
		const starts = [0];
		for (const { index } of text.toString().matchAll(/\n/g)) starts.push(index + 1);
		this.#places.set(
			path,
			lines.filter((line) => line >= 1 && line <= starts.length).map((line) => Y.createRelativePositionFromTypeIndex(text, starts[line - 1]))
		);
		this.refresh();
	}

	/** After each change of the files. */
	refresh() {
		if (this.#places.size === 0) return;
		const all = new Map<string, number[]>();
		for (const [path, places] of this.#places) {
			const text = this.project.text(path);
			const code = text?.toString() ?? '';
			const lines = new Set<number>();
			for (const place of places) {
				const now = Y.createAbsolutePositionFromRelativePosition(place, this.project.doc);
				if (text && now?.type === text) lines.add(code.slice(0, now.index).split('\n').length);
			}
			if (lines.size) all.set(path, [...lines].sort((a, b) => a - b));
			else this.#places.delete(path);
		}
		if (JSON.stringify([...all]) !== JSON.stringify([...this.lines])) this.lines = all;
	}

	/** Files get other paths by this, and with them new texts. place: the new path of each. */
	moving<T>(move: () => T, place: (path: string, result: T) => string): T {
		const before = this.lines;
		const result = move();
		for (const [path, lines] of before) if (place(path, result) !== path) this.set(place(path, result), lines);
		return result;
	}
}
