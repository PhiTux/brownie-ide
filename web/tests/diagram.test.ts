import { expect, test } from 'vitest';
import { inherit } from '../src/lib/java/inherit';
import { importFiles } from '../src/lib/project/bluej';
import { placeWithin } from '../src/lib/project/place';
import { Project } from '../src/lib/project/project';

const sources = new Map(
	Object.entries({
		'A.java': '/** class A { */\npublic class A {\n}\n',
		'B.java': 'public class B extends A { }',
		'C.java': 'class C<T extends Comparable<T>> implements I<int[]>, java.io.Serializable // {\n{ }',
		'I.java': 'public interface I<X> { }',
		'J.java': 'interface J extends I<String> {}',
		'E.java': 'enum E { X }',
		'R.java': 'record R(int[] a, String b) { }',
		'S.java': 'sealed class S permits T { }',
		'O.java': 'class O extends { }',
		'F.java': 'class F ',
		'p/P.java': 'package p; public class P {}'
	})
);
const change = (sub: string, above: string) => inherit(sources, `${sub}.java`, `${above}.java`);

test('a class is changed to inherit', () => {
	expect(change('A', 'C')).toEqual({ text: '/** class A { */\npublic class A extends C {\n}\n' });
	expect(change('B', 'C')).toEqual({ text: 'public class B extends C { }' }); // only one superclass
	expect(change('B', 'A')).toEqual({ text: 'public class B extends A { }' });
	expect(change('B', 'I')).toEqual({ text: 'public class B extends A implements I { }' });
	expect(change('C', 'A')).toEqual({ text: 'class C<T extends Comparable<T>> extends A implements I<int[]>, java.io.Serializable // {\n{ }' });
	expect(change('C', 'J')).toEqual({ text: 'class C<T extends Comparable<T>> implements I<int[]>, java.io.Serializable, J // {\n{ }' });
	expect(change('E', 'I')).toEqual({ text: 'enum E implements I { X }' });
	expect(change('R', 'I')).toEqual({ text: 'record R(int[] a, String b) implements I { }' });
	expect(change('S', 'A')).toEqual({ text: 'sealed class S extends A permits T { }' });
	expect(change('O', 'A')).toEqual({ text: 'class O extends A { }' });
	expect(change('A', 'p/P')).toEqual({ text: '/** class A { */\npublic class A extends p.P {\n}\n' });
});

test('what cannot inherit', () => {
	expect(change('A', 'A')).toEqual({ problem: 'same' });
	expect(change('A', 'B')).toEqual({ problem: 'cycle' });
	expect(change('I', 'J')).toEqual({ problem: 'cycle' });
	expect(change('I', 'A')).toEqual({ problem: 'not-possible' });
	expect(change('A', 'E')).toEqual({ problem: 'not-possible' });
	expect(change('R', 'A')).toEqual({ problem: 'not-possible' });
	expect(change('F', 'A')).toEqual({ problem: 'unfinished' });
	expect(change('p/P', 'A')).toEqual({ problem: 'package' });
});

test('a free place within the view', () => {
	const view = { x: -300, y: -200, width: 500, height: 300 };
	const size = { width: 110, height: 72 };
	expect(placeWithin(view, [], size)).toEqual({ x: -284, y: -184 });
	const near = { x: 0, y: -50 };
	expect(placeWithin(view, [], size, near)).toEqual(near);
	const taken = [{ x: -20, y: -60, width: 110, height: 54 }];
	const place = placeWithin(view, taken, size, near)!;
	expect(place.x >= 90 || place.x + 110 <= -20 || place.y >= -6 || place.y + 72 <= -60).toBe(true);
	expect(placeWithin(view, [view], size)).toBeNull();
});

test('a project is added to another', () => {
	const utf8 = (text: string) => new TextEncoder().encode(text);
	const project = new Project();
	project.addText('A.java', 'class A { int alt; }', { x: 100, y: 300 });
	project.addText('Gleich.java', 'class Gleich { }', { x: 300, y: 100 });
	const imported = importFiles(
		new Map([
			['P/package.bluej', utf8('target1.name=A\ntarget1.x=5\ntarget1.y=5\ntarget2.name=N\ntarget2.x=50\ntarget2.y=20\ntarget3.name=M\ntarget3.x=250\ntarget3.y=70')],
			['P/A.java', utf8('class A { int neu; }')],
			['P/Gleich.java', utf8('class Gleich { }')],
			['P/N.java', utf8('class N { }')],
			['P/M.java', utf8('class M { }')],
			['P/bild.png', new Uint8Array([1, 2])]
		])
	);
	expect(project.conflicts(imported)).toEqual(['A.java']);
	expect(project.merge(imported, false).sort()).toEqual(['M.java', 'N.java', 'bild.png']);
	expect(project.text('A.java')!.toString()).toContain('alt');
	// Below the others, and among themselves as before.
	expect(project.diagram.get('N.java')).toEqual({ x: 100, y: 400 });
	expect(project.diagram.get('M.java')).toEqual({ x: 300, y: 450 });
	expect(project.merge(imported, true)).toEqual(['A.java']);
	expect(project.text('A.java')!.toString()).toContain('neu');
	expect(project.diagram.get('A.java')).toEqual({ x: 100, y: 300 });
});
