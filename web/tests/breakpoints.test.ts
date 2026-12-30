import { expect, test, vi } from 'vitest';
import { Breakpoints } from '../src/lib/breakpoints.svelte';
import { codeLines, lineFrom } from '../src/lib/java/lines';
import { Project } from '../src/lib/project/project';

// Without the compiler of Svelte, it is only the value.
vi.stubGlobal('$state', { raw: (value: unknown) => value });

test('points move along with the code', () => {
	const project = new Project();
	project.addText('a.py', 'a = 1\nb = 2\n\nc = 3');
	const changed = vi.fn();
	const points = new Breakpoints(project, changed);
	points.toggle('a.py', 4);
	points.toggle('a.py', 2);
	expect(points.of('a.py')).toEqual([2, 4]);
	expect(changed).toHaveBeenCalledTimes(2);
	const text = project.text('a.py')!;
	text.insert(0, '# neu\n');
	points.refresh();
	expect(points.of('a.py')).toEqual([3, 5]);
	// A new line before one that has a point.
	text.insert(text.toString().indexOf('b'), '\n');
	points.refresh();
	expect(points.of('a.py')).toEqual([4, 6]);
	points.toggle('a.py', 4);
	points.moving(() => project.movePath('a.py', 'c/d.py'), (path) => (path === 'a.py' ? 'c/d.py' : path));
	points.refresh();
	expect([...points.lines]).toEqual([['c/d.py', [6]]]);
	project.remove('c/d.py');
	points.refresh();
	expect(points.lines.size).toBe(0);
});

test('the lines of a class file', () => {
	// The smallest class with a method: package a, source B.java, line 7.
	const bytes: number[] = [0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65];
	const u2 = (n: number) => bytes.push(n >> 8, n & 255);
	const u4 = (n: number) => (u2(n >> 16), u2(n & 65535));
	const names = ['SourceFile', 'B.java', 'Code', 'LineNumberTable', 'm', '()V'];
	u2(names.length + 3);
	for (const name of names) (bytes.push(1), u2(name.length), bytes.push(...new TextEncoder().encode(name)));
	bytes.push(5, 0, 0, 0, 0, 0, 0, 0, 1); // a long, which counts twice
	for (const n of [0x20, 0, 0, 0, 0, 1]) u2(n);
	for (const n of [0, 5, 6, 1, 3]) u2(n);
	u4(12 + 1 + 6 + 2 + 4);
	u2(0), u2(1), u4(1), bytes.push(0xb1), u2(0), u2(1);
	u2(4), u4(6), u2(1), u2(0), u2(7);
	u2(1), u2(1), u4(2), u2(2);
	expect([...codeLines({ 'a.B': new Uint8Array(bytes) })]).toEqual([['a/B.java', [7]]]);
	expect(lineFrom([3, 7], 4)).toBe(7);
	expect(lineFrom([3, 7], 8)).toBeNull();
});
