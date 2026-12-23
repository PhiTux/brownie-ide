import 'fake-indexeddb/auto';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { analyse, arrows, codeOnly, template } from '../src/lib/java/source';
import { ArgumentError, formatValue, parseArgument, shortType, straighten, writeArgument } from '../src/lib/java/values';
import { importFiles, sortOf } from '../src/lib/project/bluej';
import { Project, fileName } from '../src/lib/project/project';
import { formatProperties, parseProperties } from '../src/lib/project/properties';
import { createProject, deleteProject, listProjects, openProject } from '../src/lib/project/store';
import { decodeText, readZip } from '../src/lib/project/zip';

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A ZIP as Windows writes it: names in code page 850, without a flag. */
function windowsZip(files: Record<string, string>): Uint8Array {
	const codes: Record<string, number> = { ä: 0x84, ö: 0x94, ü: 0x81, ß: 0xe1, Ä: 0x8e, Ö: 0x99, Ü: 0x9a };
	// Same length in bytes, replaced afterwards.
	const plain = Object.fromEntries(Object.entries(files).map(([name, text]) => [name.replace(/[äöüßÄÖÜ]/g, '~'), utf8(text)]));
	const data = zipSync(plain);
	for (const name of Object.keys(files)) {
		const search = utf8(name.replace(/[äöüßÄÖÜ]/g, '~'));
		for (let at = 0; at < data.length - search.length; at++) {
			if (search.every((byte, i) => data[at + i] === byte)) [...name].forEach((char, i) => codes[char] && (data[at + i] = codes[char]));
		}
	}
	return data;
}

const PACKAGE = `#BlueJ package file
dependency1.from=Kugel
dependency1.to=Alt
dependency1.type=UsesDependency
editor.fx.0.height=739
package.numDependencies=1
package.numTargets=3
project.charset=UTF-8
target1.height=50
target1.name=K\\u00F6rper
target1.showInterface=true
target1.type=AbstractTarget
target1.width=81
target1.x=240
target1.y=80
target2.name=Kugel
target2.type=ClassTarget
target2.x=160
target2.y=180
target3.name=util
target3.type=PackageTarget
target3.x=5
target3.y=6
`;
const BODIES = {
	'Körper - Lösung/package.bluej': PACKAGE,
	'Körper - Lösung/Körper.java': 'public abstract class Körper { abstract double gibVolumen(); }',
	'Körper - Lösung/Kugel.java': 'public class Kugel extends Körper { double gibVolumen() { return 1; } }',
	'Körper - Lösung/Kugel.class': 'x',
	'Körper - Lösung/Kugel.ctxt': 'x',
	'Körper - Lösung/README.TXT': 'Lies mich'
};

describe('ZIP', () => {
	it('reads names in the code page of Windows', async () => {
		const files = await readZip(windowsZip(BODIES));
		expect([...files.keys()]).toEqual(Object.keys(BODIES));
	});
	it('reads names declared as UTF-8, even if all their characters fit in a byte', async () => {
		const files = await readZip(zipSync({ 'Körper.java': utf8('a'), 'Ä/ß.java': utf8('b') }));
		expect([...files.keys()]).toEqual(['Körper.java', 'Ä/ß.java']);
	});
	it('reads names from macOS: UTF-8 without a flag, decomposed', async () => {
		const data = zipSync({ ['Ko\u0308rper.java']: utf8('a') });
		for (let i = 0; i < data.length - 10; i++) {
			if (data[i] === 0x50 && data[i + 1] === 0x4b && data[i + 2] === 1) data[i + 9] &= ~8;
			if (data[i] === 0x50 && data[i + 1] === 0x4b && data[i + 2] === 3) data[i + 7] &= ~8;
		}
		expect([...(await readZip(data)).keys()]).toEqual(['Körper.java']);
	});
	it('leaves out paths that lead out of the ZIP', async () => {
		const files = await readZip(zipSync({ '../a.java': utf8('a'), '/b.java': utf8('b'), 'x/../../c.java': utf8('c'), 'd.java': utf8('d') }));
		expect([...files.keys()]).toEqual(['d.java']);
	});
	it('refuses what is not a ZIP', async () => {
		await expect(readZip(utf8('no zip at all, but long enough to look for its end'))).rejects.toThrow('invalid');
	});
	it('reads text in UTF-8 and in the encoding of old Windows projects', () => {
		expect(decodeText(utf8('\ufeffGröße\r\nx'))).toBe('Größe\nx');
		expect(decodeText(Uint8Array.of(0x47, 0x72, 0xf6, 0xdf, 0x65))).toBe('Größe');
	});
});

describe('properties', () => {
	it('come back as they were', () => {
		const properties = { a: ' x', 'b c': 'K\u00f6rper\n\t=:\\', d: '', 'e#': 'C:\\tmp !' };
		expect(parseProperties(formatProperties(properties, 'c'))).toEqual(properties);
	});
	it('reads separators, comments and continued lines', () => {
		expect(parseProperties('# x\n! y\na = 1\nb:2\nc 3\nd=4\\\n   5\nleer')).toEqual({ a: '1', b: '2', c: '3', d: '45', leer: '' });
	});
});

describe('BlueJ project', () => {
	it('is imported with its places, without compiled files', async () => {
		const project = importFiles(await readZip(windowsZip(BODIES)));
		expect(project.name).toBe('Körper - Lösung');
		expect([...project.texts.keys()]).toEqual(['Körper.java', 'Kugel.java', 'README.TXT']);
		expect(project.positions.get('Körper.java')).toEqual({ x: 240, y: 80 });
	});
	it('is exported with what BlueJ keeps in package.bluej', async () => {
		const project = new Project();
		const imported = importFiles(await readZip(windowsZip(BODIES)));
		project.fill(imported, imported.name!);
		project.move('Kugel.java', { x: 12.4, y: -5 });
		project.addText('Haus.java', template('Haus', 'class') + '// Kugel\nclass X { Kugel k; }');
		const files = unzipSync(await project.toZip());
		const properties = parseProperties(new TextDecoder().decode(files['Körper - Lösung/package.bluej']));
		const target = (name: string) => Object.keys(properties).find((key) => properties[key] === name && key.endsWith('.name'))!.slice(0, -5);
		expect(properties['editor.fx.0.height']).toBe('739');
		expect(properties['package.numTargets']).toBe('4');
		expect(properties[`${target('Körper')}.width`]).toBe('81');
		expect(properties[`${target('Körper')}.showInterface`]).toBe('true');
		expect(properties[`${target('Körper')}.type`]).toBe('AbstractTarget');
		expect(properties[`${target('Kugel')}.x`]).toBe('12');
		// BlueJ has no places above 0, so all have moved down by 5.
		expect(project.diagram.get('Kugel.java')).toEqual({ x: 12, y: -5 });
		expect(properties[`${target('Kugel')}.y`]).toBe('0');
		expect(properties[`${target('Körper')}.y`]).toBe('85');
		expect(properties[`${target('util')}.type`]).toBe('PackageTarget');
		expect(properties['dependency1.from']).toBe('Haus');
		expect(properties['dependency1.to']).toBe('Kugel');
		expect(properties['package.numDependencies']).toBe('1');
		expect(Object.keys(files)).toContain('Körper - Lösung/README.TXT');
	});
	it('is found next to other files, with packages below it', () => {
		const files = new Map([
			['a/b/package.bluej', utf8('')],
			['a/b/Main.java', utf8('class Main {}')],
			['a/b/util/package.bluej', utf8('target1.name=Liste\ntarget1.x=7\ntarget1.y=8')],
			['a/b/util/Liste.java', utf8('package util; public class Liste {}')],
			['a/b/bild.png', Uint8Array.of(1, 2)],
			['a/b/+libs/x.dll', Uint8Array.of(1)],
			['a/lies.txt', utf8('')]
		]);
		const project = importFiles(files);
		expect(project.name).toBe('b');
		expect([...project.texts.keys()]).toEqual(['Main.java', 'util/Liste.java']);
		expect([...project.binaries.keys()]).toEqual(['bild.png']);
		expect(project.unusable).toEqual(['+libs/x.dll']);
		expect(project.positions.get('util/Liste.java')).toEqual({ x: 7, y: 8 });
	});
	it('can be a ZIP that never saw BlueJ', () => {
		expect([...importFiles(new Map([['A.java', utf8('')], ['p/B.java', utf8('')]])).texts.keys()]).toEqual(['A.java', 'p/B.java']);
		expect(() => importFiles(new Map([['a.txt', utf8('')]]))).toThrow('no-sources');
	});
});

describe('project', () => {
	it('renames a class wherever the code mentions it', () => {
		const project = new Project();
		project.addText('Kugel.java', 'public class Kugel {\n  // Kugel\n  public Kugel() { String s = "Kugel"; }\n  Kugelschreiber k;\n}');
		project.addText('Test.java', 'class Test { Kugel k = new Kugel(); }');
		const position = project.diagram.get('Kugel.java');
		expect(project.renameClass('Kugel.java', 'Ball')).toBe('Ball.java');
		expect(project.text('Ball.java')!.toString()).toBe('public class Ball {\n  // Kugel\n  public Ball() { String s = "Kugel"; }\n  Kugelschreiber k;\n}');
		expect(project.text('Test.java')!.toString()).toBe('class Test { Ball k = new Ball(); }');
		expect(project.diagram.get('Ball.java')).toEqual(position);
		expect(project.files.has('Kugel.java')).toBe(false);
	});
	it('gives classes places that do not overlap', () => {
		const project = new Project();
		for (let i = 0; i < 12; i++) project.addText(`K${i}.java`, `class K${i} {}`);
		const places = [...project.diagram.values()];
		for (const a of places) for (const b of places) expect(a === b || Math.abs(a.x - b.x) >= 150 || Math.abs(a.y - b.y) >= 70).toBe(true);
	});
	it('is kept in the browser, with its changes', async () => {
		const id = await createProject((project) => {
			project.name = 'Test';
			project.addText('A.java', 'class A { B b; }');
			project.addText('B.java', 'class B {}');
		});
		const first = (await openProject(id))!;
		first.project.text('A.java')!.insert(0, '// neu\n');
		await first.close();
		const second = (await openProject(id))!;
		expect(second.project.text('A.java')!.toString()).toBe('// neu\nclass A { B b; }');
		await second.close();
		const [entry] = await listProjects();
		expect(entry).toMatchObject({ id, name: 'Test', classes: 2, lines: [[0, 1]] });
		await deleteProject(id);
		expect(await listProjects()).toEqual([]);
		expect(await openProject(id)).toBeNull();
	});
	it('has a name that works as a file name', () => {
		expect(fileName('a/b: "c"?')).toBe('a-b- -c--');
		expect(fileName(' .. ')).toBe('Projekt');
	});
});

describe('Java source', () => {
	it('blanks comments and strings, but keeps the places', () => {
		const source = 'a /* class B */ "class \\"C" \'"\' // d\n"""\nclass "E"\n""" f "offen\ng';
		const code = codeOnly(source);
		expect(code.length).toBe(source.length);
		expect(code.replace(/\s+/g, ' ')).toBe('a f g');
	});
	it('finds the type, its kind and its supertypes', () => {
		expect(analyse('/** class Falsch */ package a.b; import java.util.*;\npublic abstract class Körper<T extends Comparable<T>> extends java.awt.Panel implements Runnable, Comparable<Körper> { class Innen extends X {} }')).toMatchObject({
			package: 'a.b', name: 'Körper', kind: 'abstract', isPublic: true, extends: ['Panel'], implements: ['Runnable', 'Comparable']
		});
		expect(analyse('class A {} public interface B extends C, D {}')).toMatchObject({ name: 'B', kind: 'interface', extends: ['C', 'D'] });
		expect(analyse('public record Punkt(int x, int y) implements Form {}')).toMatchObject({ name: 'Punkt', kind: 'record', implements: ['Form'] });
		expect(analyse('@Marke public enum E { A }')).toMatchObject({ name: 'E', kind: 'enum' });
		expect(analyse('public sealed interface F permits G {}')).toMatchObject({ name: 'F', extends: [] });
		expect(analyse('void main() { int record = 1; }')).toMatchObject({ name: null });
		expect(analyse('import org.junit.jupiter.api.Test; class T { @Test void t() {} }').isTest).toBe(true);
		expect(analyse('class T { // @Test\n }').isTest).toBe(false);
	});
	it('finds a main that Java can start', () => {
		const starts = (method: string) => analyse(`class A { int x; ${method} { } }`).hasMain;
		for (const method of ['public static void main(String[] args)', 'static void main(final String... a)', 'void main()', 'public static void main(String args[])', 'private int y; void main()']) expect(starts(method), method).toBe(true);
		for (const method of ['private static void main(String[] args)', 'void main(int x)', 'int main()', 'void mainly()', '// void main()\n void a()']) expect(starts(method), method).toBe(false);
	});
	it('copes with unfinished code', () => {
		for (const source of ['', 'class', 'public class A {', 'class A extends', '}}} class B {', '"', '/*', 'package']) expect(() => analyse(source)).not.toThrow();
		expect(analyse('}}} class B {').name).toBe('B');
	});
	it('draws each arrow once', () => {
		const sources = new Map([
			['A.java', analyse('class A extends B implements C { B b; D d; D e; A a; String s; }')],
			['B.java', analyse('class B {}')],
			['C.java', analyse('interface C {}')],
			['D.java', analyse('class D { /* A */ }')]
		]);
		expect(arrows(sources)).toEqual([
			{ from: 'A.java', to: 'B.java', type: 'extends' },
			{ from: 'A.java', to: 'C.java', type: 'implements' },
			{ from: 'A.java', to: 'D.java', type: 'uses' }
		]);
	});
});

describe('arguments', () => {
	const objects = new Map([['kugel1', 7]]);
	const parse = (text: string, type: string) => parseArgument(text, type, objects);
	const problem = (text: string, type: string) => {
		try {
			parse(text, type);
		} catch (e) {
			return (e as ArgumentError).problem;
		}
	};
	it('are read by the type of the parameter', () => {
		expect(parse(' 42 ', 'int')).toBe(42);
		expect(parse('1_000', 'int')).toBe(1000);
		expect(parse('-9223372036854775808L', 'long')).toBe(-9223372036854775808n);
		expect(parse('5', 'long')).toBe(5n);
		expect(parse('1.5', 'double')).toBe(1.5);
		expect(parse('2', 'double')).toBe(2);
		expect(parse('1.5f', 'float')).toBe(1.5);
		expect(parse('1e3', 'java.lang.Double')).toBe(1000);
		expect(parse('true', 'boolean')).toBe(true);
		expect(parse("'ä'", 'char')).toBe('ä');
		expect(parse("'\\n'", 'char')).toBe('\n');
		expect(parse('null', 'java.lang.Integer')).toBeNull();
	});
	it('take text only with quotes', () => {
		expect(parse('"a\\n\\"b"', 'java.lang.String')).toBe('a\n"b');
		expect(parse('""', 'java.lang.String')).toBe('');
		expect(parse('"kugel1"', 'java.lang.String')).toBe('kugel1');
		for (const text of ['rot', "'rot'", '"rot', '"a"b"', '"\\q"', '5']) expect(problem(text, 'java.lang.String')).toBe('string');
		expect(straighten('„rot“')).toBe('"rot"');
		expect(straighten('"geht’s „so“"')).toBe('"geht’s „so“"');
		expect(straighten('‘a’')).toBe("'a'");
	});
	it('take objects and arrays', () => {
		expect(parse('kugel1', 'Kugel')).toEqual({ id: 7 });
		expect(parse('{1, 2,3}', 'int[]')).toEqual([1, 2, 3]);
		expect(parse('new int[] {1}', 'int[]')).toEqual([1]);
		expect(parse('{{1},{}}', 'int[][]')).toEqual([[1], []]);
		expect(parse('{"a,b", "c"}', 'java.lang.String[]')).toEqual(['a,b', 'c']);
		expect(parse('{}', 'Kugel[]')).toEqual([]);
		expect(parse('3', 'java.lang.Object')).toBe(3);
		expect(parse('"3"', 'java.lang.Object')).toBe('3');
	});
	it('say what is wrong', () => {
		for (const [text, type, wrong] of [
			['1.5', 'int', 'integer'],
			['010', 'int', 'integer'],
			['5L', 'int', 'integer'],
			['2147483648', 'int', 'range'],
			['2147483648', 'long', 'long'],
			['5', 'java.lang.Long', 'long'],
			['', 'int', 'empty'],
			['', 'java.lang.String', 'empty'],
			['abc', 'double', 'number'],
			['1,5', 'double', 'comma'],
			['2', 'java.lang.Double', 'double'],
			['1.5', 'float', 'float'],
			['ja', 'boolean', 'boolean'],
			['x', 'char', 'char'],
			["'ab'", 'char', 'char'],
			['1, 2', 'int[]', 'array'],
			['{1, a}', 'int[]', 'integer'],
			['{a}', 'java.lang.String[]', 'string'],
			['kugel2', 'Kugel', 'object'],
			['kugel1', 'int', 'integer']
		]) expect(problem(text, type), text).toBe(wrong);
	});
	it('and results are shown as in Java', () => {
		expect(shortType('java.util.Map<java.lang.String, java.util.List<a.B$C>>')).toBe('Map<String, List<B.C>>');
		expect(formatValue({ type: 'java.lang.String', value: 'a"\n' })).toBe('"a\\"\\n"');
		expect(formatValue({ type: 'double', value: 3 })).toBe('3.0');
		expect(formatValue({ type: 'int[]', id: 1, length: 3 })).toBe('int[3]');
		expect(formatValue({ type: 'Kugel', value: null })).toBe('null');
	});
});

it('arguments are shown as valid Java', () => {
	const objects = new Map([['k', 7]]);
	const write = (text: string, type: string) => writeArgument(text, type, parseArgument(text, type, objects));
	for (const [text, type, java] of [
		[' "rot" ', 'java.lang.String', '"rot"'],
		['k', 'java.lang.String', 'k'],
		['1.5f', 'float', '1.5f'],
		['5', 'byte', '(byte) 5'],
		['null', 'Konto', 'null'],
		['{1, 2}', 'int[]', 'new int[] {1, 2}'],
		['new int[] {1}', 'int[]', 'new int[] {1}'],
		['{{"a"}, {}}', 'java.lang.String[][]', 'new String[][] {{"a"}, {}}']
	]) expect(write(text, type)).toBe(java);
});

it('files that are no classes get other names of the same sort', () => {
	const project = new Project();
	project.addText('a/notiz.txt', 'eins');
	project.files.set('a/bild.png', new Uint8Array([1]));
	expect(project.renameOther('a/notiz.txt', 'liste.csv')).toBe('a/liste.csv');
	expect(project.text('a/liste.csv')?.toString()).toBe('eins');
	expect(project.renameOther('a/bild.png', 'foto.png')).toBe('a/foto.png');
	expect([...project.files.keys()].sort()).toEqual(['a/foto.png', 'a/liste.csv']);
	expect(['x.txt', 'x.java', 'x.jar', 'x.png', 'x.class', 'package.bluej', 'README.TXT'].map(sortOf)).toEqual(['text', 'source', 'library', 'binary', 'none', 'none', 'text']);
});
