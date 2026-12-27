import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { importFiles } from '../src/lib/project/bluej';
import { Project } from '../src/lib/project/project';
import { createProject, listProjects } from '../src/lib/project/store';
import { brief } from '../src/lib/python/recorded';
import { clearedAt, terminalText, withPlaces } from '../src/lib/python/terminal';

const utf8 = (text: string) => new TextEncoder().encode(text);
const plain = (text: string) =>
	terminalText(text)
		.map((piece) => piece.text)
		.join('');

describe('what programs print', () => {
	it('writes over a line', () => {
		expect(plain('10 %\r50 %\r100 %\nfertig\r\nabc\b\bX')).toBe('100 %\nfertig\naXc');
		expect(plain('lang\rx')).toBe('xang');
	});
	it('has colours', () => {
		expect(terminalText('a\x1b[31mrot\x1b[1m!\x1b[0m b\x1b[94mc\x1b[38;5;2md\x1b[38;2;1;2;3me')).toEqual([
			{ text: 'a' },
			{ text: 'rot', color: 1 },
			{ text: '!', color: 1, bold: true },
			{ text: ' b' },
			{ text: 'c', color: 12 },
			{ text: 'd', color: 2 },
			{ text: 'e', color: 2 }
		]);
		expect(plain('a\x1b[2Kb\x1b]0;Titel\x07c')).toBe('abc');
	});
	it('is cleared', () => {
		expect('alt\x1b[H\x1b[2Jneu'.slice(clearedAt('alt\x1b[H\x1b[2Jneu'))).toBe('neu');
		expect(clearedAt('nichts')).toBe(0);
	});
	it('leads to the code', () => {
		const text = 'x\n  File "a/b.py", line 12, in f\n  File "/lib/json.py", line 3';
		expect(withPlaces([{ text }], (path) => path === 'a/b.py')).toEqual([{ text: 'x\n  ' }, { text: 'File "a/b.py", line 12', place: { path: 'a/b.py', line: 12 } }, { text: ', in f\n  File "/lib/json.py", line 3' }]);
	});
});

it('values are written in one line', () => {
	const number = (n: number) => ({ type: 'int', text: String(n) });
	const objects = {
		1: { type: 'list', kind: 'list', length: 3, elements: [number(1), { id: 2 }, { id: 3 }] },
		2: { type: 'tuple', kind: 'list', length: 1, elements: [number(5)] },
		3: { type: 'dict', kind: 'map', length: 1, elements: [{ type: 'str', text: "'a'" }, { id: 1 }] },
		4: { type: 'list', kind: 'list', length: 500, elements: Array.from({ length: 100 }, (_, i) => number(i)) },
		5: { type: 'set', kind: 'list', length: 0, elements: [] },
		6: { type: 'Konto', kind: 'object', fields: [] },
		7: { type: 'deque', kind: 'list', length: 1, elements: [number(1)] }
	} as never;
	const of = (id: number) => brief({ id } as never, objects);
	expect(of(1)).toBe("[1, (5,), {'a': […]}]");
	expect(of(4)).toMatch(/^\[0, 1, 2, .*, …\]$/);
	expect(of(4).length).toBeLessThan(75);
	expect([5, 6, 7].map(of)).toEqual(['set()', 'Konto', 'deque([1])']);
});

describe('a project in Python', () => {
	const files = new Map([
		['Spiel/Level1.py', utf8('print(1)\r\n')],
		['Spiel/src/welt.py', utf8('x = 1\n')],
		['Spiel/src/levels.dat', utf8('ä 1')],
		['Spiel/src/bild.png', new Uint8Array([137, 80, 78, 71, 0])],
		['Spiel/src/__pycache__/welt.cpython-314.pyc', new Uint8Array([1])]
	]);
	it('is imported and exported as it is', async () => {
		const imported = importFiles(files);
		expect(imported.language).toBe('python');
		expect([...imported.texts]).toEqual([
			['Level1.py', 'print(1)\n'],
			['src/welt.py', 'x = 1\n'],
			['src/levels.dat', 'ä 1']
		]);
		expect([...imported.binaries.keys()]).toEqual(['src/bild.png']);
		const project = new Project();
		project.fill(imported, 'Spiel');
		expect(project.language).toBe('python');
		expect([...project.sources().keys()].sort()).toEqual(['Level1.py', 'src/welt.py']);
		expect(Object.keys(unzipSync(await project.toZip())).sort()).toEqual(['Spiel/Level1.py', 'Spiel/src/bild.png', 'Spiel/src/levels.dat', 'Spiel/src/welt.py']);
	});
	it('is one in the list', async () => {
		await createProject((project) => project.fill(importFiles(files), 'Spiel'));
		expect((await listProjects()).find(({ name }) => name === 'Spiel')).toMatchObject({ language: 'python', classes: 2 });
	});
	it('is one in Java if it has classes', () => {
		expect(importFiles(new Map([['A.java', utf8('class A {}')], ['werkzeug.py', utf8('')]])).language).toBe('java');
	});
});
