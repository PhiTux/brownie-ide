import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readChosen, type Chosen } from '../src/lib/project/import';

const bytes = (text: string) => new TextEncoder().encode(text);
const chosen = (files: Record<string, string | Uint8Array>): Chosen[] => Object.entries(files).map(([path, data]) => ({ path, file: new File([data as BlobPart], path.split('/').at(-1)!) }));
const zip = (files: Record<string, string>) => chosen({ 'p.zip': zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, bytes(text)]))) });
const read = async (files: Chosen[], forTask = true) => {
	const { imported, parts } = await readChosen(files, { keepTests: true, forTask });
	return { text: parts?.text ?? null, pdfs: parts?.pdfs.map(({ name }) => name) ?? [], files: [...imported.texts.keys(), ...imported.binaries.keys()].sort() };
};

describe('what belongs to the text of a task', () => {
	it('is taken out of a project', async () => {
		expect(await read(zip({ 'Konto/Konto.java': 'class Konto {}', 'Konto/docs/README.MD': '# Konto\n', 'Konto/a.pdf': '%PDF', 'Konto/daten.txt': 'x' }))).toEqual({ text: '# Konto', pdfs: ['a.pdf'], files: ['Konto.java', 'daten.txt'] });
	});
	it('stays in it if there are several Markdown files', async () => {
		expect(await read(zip({ 'main.py': 'pass', 'a.md': 'A', 'b.md': 'B', 'x/1.pdf': '%PDF', 'y/1.pdf': '%PDF' }))).toEqual({ text: null, pdfs: ['x - 1.pdf', 'y - 1.pdf'], files: ['a.md', 'b.md', 'main.py'] });
	});
	it('may be all there is', async () => {
		expect(await read(chosen({ 'Blatt.pdf': '%PDF' }))).toEqual({ text: null, pdfs: ['Blatt.pdf'], files: [] });
		expect(await read(chosen({ '10.md': 'zehn', '2.md': 'zwei' }))).toEqual({ text: 'zwei\n\nzehn', pdfs: [], files: [] });
		await expect(read(chosen({ 'a.md': 'x'.repeat(20_001) }))).rejects.toThrow('text-too-long');
	});
	it('is not looked for in the projects of students', async () => {
		expect(await read(chosen({ 'A.java': 'class A {}', 'a.md': 'A', 'b.pdf': '%PDF' }), false)).toEqual({ text: null, pdfs: [], files: ['A.java', 'a.md', 'b.pdf'] });
		await expect(read(chosen({ 'b.pdf': '%PDF' }), false)).rejects.toThrow('no-sources');
	});
});
