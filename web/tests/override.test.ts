import { describe, expect, test } from 'vitest';
import { memberPlace, overrides, writeMethod, type Known } from '../src/lib/java/override';
import type { CompletionItem, Completions, ClassInfo } from '../src/lib/runtime/runtime';

/** | is the cursor. */
const place = (text: string) => memberPlace(text.replace('|', ''), text.indexOf('|'));
const FORM = `public abstract class Form {
    // void malen()
    protected abstract double flaeche(int stellen);
    public void malen() { zeichne(1); }
    void hilfe(String[] a, java.util.Map<String, Integer> b) { }
    private void geheim() { }
    public final void fest() { }
    public abstract Farbe farbe();
}`;
const method = (name: string, type: string, parameters: CompletionItem['parameters'] = [], more: Partial<CompletionItem> = {}): CompletionItem => ({ name, kind: 'method', distance: 1, type, parameters, owner: 'Form', ...more });
const answer = (...items: CompletionItem[]): Completions => ({ start: 0, context: 'member', items });
const known = (sources: string[] = [FORM], classes: Record<string, Partial<ClassInfo>> = {}): Known => ({
	sources,
	describe: async (name) => {
		if (!classes[name]) throw new Error('no class ' + name);
		return classes[name] as ClassInfo;
	}
});

describe('where a method can begin', () => {
	test('right in the braces of a class', () => {
		expect(place('class A { fl| }')).not.toBeNull();
		expect(place('class A {\n    int x;\n    void a() { }\n\n    @Override\n    public double fl|\n}')).not.toBeNull();
		expect(place('enum A { X; fl| }')).not.toBeNull();
		expect(place('class A { Runnable r = new Runnable() { ru| }; }')).not.toBeNull();
	});
	test('not elsewhere', () => {
		for (const text of ['class A { void a() { fl| } }', 'interface A { fl| }', 'fl|', 'class A { int x = fl| }', 'class A { /* fl| */ }', 'class A { void a(int fl|) { } }', 'class A { void a() { if (x) { fl| } } }', 'class A { String s = "fl|"; }']) expect(place(text), text).toBeNull();
	});
	test('with what is written of it already', () => {
		const text = 'class A {\n    public double fl\n}';
		const found = memberPlace(text, text.indexOf('fl') + 2)!;
		expect(found.start).toBe(text.indexOf('public'));
		expect(found.probe.slice(0, found.offset)).toMatch(/\{ this\.fl$/);
	});
});

test('what is known of the methods', async () => {
	const found = await overrides(
		answer(
			method('flaeche', 'double', [{ name: 'stellen', type: 'int' }]),
			method('malen', 'void'),
			method('hilfe', 'void', [{ name: 'a', type: 'String[]' }, { name: 'b', type: 'Map<String,Integer>' }]),
			method('geheim', 'void'),
			method('fest', 'void'),
			method('eigene', 'void', [], { distance: 0 }),
			method('farbe', 'Farbe')
		),
		'class Kreis extends Form { }',
		known([FORM, 'package farben;\npublic enum Farbe { ROT }'])
	);
	expect(found.map((s) => [s.label, s.method!.head, s.method!.body])).toEqual([
		['flaeche(int stellen)', 'protected double flaeche(int stellen)', ''],
		['malen()', 'public void malen()', 'super.malen();'],
		['hilfe(String[] a, Map<String,Integer> b)', 'void hilfe(String[] a, Map<String,Integer> b)', 'super.hilfe(a, b);'],
		['farbe()', 'public Farbe farbe()', '']
	]);
	expect(found[0].boost).toBeGreaterThan(found[1].boost);
	expect(found[2].method!.imports).toEqual([{ name: 'Map', from: 'java.util' }]);
	expect(found[3].method!.imports).toEqual([{ name: 'Farbe', from: 'farben' }]);
});

test('interfaces, of the project and of Java', async () => {
	const listener: Partial<ClassInfo> = {
		methods: [{ name: 'actionPerformed', signature: '', modifiers: ['public', 'abstract'], varArgs: false, parameters: [{ name: 'arg0', type: 'java.awt.event.ActionEvent', genericType: '' }], returnType: 'void', genericReturnType: 'void' }]
	};
	const found = await overrides(
		answer(method('actionPerformed', 'void', [{ name: null, type: 'ActionEvent' }], { owner: 'ActionListener' }), method('laufen', 'int', [], { owner: 'Laeufer' })),
		'import java.awt.event.ActionListener;\nclass A implements ActionListener, Laeufer { }',
		known(['interface Laeufer { int laufen(); }'], { 'java.awt.event.ActionListener': listener })
	);
	expect(found.map((s) => s.method)).toEqual([
		{ head: 'public void actionPerformed(ActionEvent e)', body: '', imports: [{ name: 'ActionEvent', from: 'java.awt.event' }] },
		{ head: 'public int laufen()', body: '', imports: [] }
	]);
});

test('writing one', () => {
	const code = 'import java.awt.event.ActionListener;\n\nclass A {\n    public act\n}';
	const from = code.indexOf('public');
	const { changes, cursor } = writeMethod(code, from, from + 10, { head: 'public void actionPerformed(ActionEvent e)', body: '', imports: [{ name: 'ActionEvent', from: 'java.awt.event' }] });
	let written = code;
	for (const { from, to = from, insert } of [...changes].reverse()) written = written.slice(0, from) + insert + written.slice(to);
	expect(written).toBe('import java.awt.event.ActionListener;\nimport java.awt.event.ActionEvent;\n\nclass A {\n    @Override\n    public void actionPerformed(ActionEvent e) {\n        \n    }\n}');
	expect(written.slice(0, cursor)).toMatch(/\{\n {8}$/);
});
