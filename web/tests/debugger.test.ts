import { expect, test } from 'vitest';
import { brief, laterOutput } from '../src/lib/java/recorded';
import type { OutputEntry } from '../src/lib/workspace.svelte';

test('what is printed after a step is found, counted in bytes', () => {
	const output: OutputEntry[] = [
		{ key: 1, kind: 'out', fd: 1, text: 'before the run' },
		{ key: 2, kind: 'call', text: 'Haupt.main()' },
		{ key: 3, kind: 'out', fd: 1, text: 'Größe?\n' },
		{ key: 4, kind: 'input', text: '3\n' },
		{ key: 5, kind: 'out', fd: 1, text: 'viel\nmehr\n' },
		{ key: 6, kind: 'error', fd: 2, text: 'oh\n' },
		{ key: 7, kind: 'info', text: 'Programm beendet' }
	];
	const later = (out: number, err: number, atEnd = false) => [...laterOutput(output, 2, [out, err], atEnd)];
	expect(later(0, 0)).toEqual([[3, 0], [4, 0], [5, 0], [6, 0], [7, 0]]);
	expect(later(6, 0)).toEqual([[3, 4], [4, 0], [5, 0], [6, 0], [7, 0]]); // "Größ"
	expect(later(9, 0)).toEqual([[5, 0], [6, 0], [7, 0]]);
	expect(later(14, 3)).toEqual([[5, 5], [7, 0]]);
	expect(later(19, 3, true)).toEqual([]);
});

test('values in one line', () => {
	const objects = {
		1: { type: 'int[]', kind: 'array' as const, length: 3 },
		2: { type: 'java.util.ArrayList', kind: 'list' as const, length: 2 },
		3: { type: 'karten.Farbe', kind: 'text' as const, text: 'ROT' },
		4: { type: 'karten.Karte', kind: 'object' as const }
	};
	expect(brief({ id: 1 }, objects)).toBe('int[3]');
	expect(brief({ id: 2 }, objects)).toBe('ArrayList (2)');
	expect(brief({ id: 3 }, objects)).toBe('ROT');
	expect(brief({ id: 4 }, objects)).toBe('Karte');
	expect(brief({ type: 'java.lang.Long', value: '5' }, objects)).toBe('5');
	expect(brief({ type: 'java.lang.String', value: '5' }, objects)).toBe('"5"');
	expect(brief({ type: 'java.lang.Character', value: 'x' }, objects)).toBe("'x'");
	expect(brief({ type: 'java.lang.Double', value: 2 }, objects)).toBe('2.0');
	expect(brief({ value: null }, objects)).toBe('null');
});
