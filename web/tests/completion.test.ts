import { describe, expect, test } from 'vitest';
import { importFor, matching, packageParts, plainDoc, suggestions } from '../src/lib/java/completion';
import type { Completions } from '../src/lib/runtime/runtime';

const apply = (code: string, name: string, from: string) => {
	const added = importFor(code, name, from);
	return added && 'at' in added ? code.slice(0, added.at) + added.text + code.slice(added.at) : added;
};

describe('imports', () => {
	test('go after the last one', () => {
		expect(apply('import java.awt.*;\nimport javax.swing.JFrame;\n\nclass A {}', 'ArrayList', 'java.util')).toBe('import java.awt.*;\nimport javax.swing.JFrame;\nimport java.util.ArrayList;\n\nclass A {}');
	});
	test('go after the package, or to the top', () => {
		expect(apply('package a.b;\n\nclass A {}', 'List', 'java.util')).toBe('package a.b;\n\nimport java.util.List;\n\nclass A {}');
		expect(apply('/** A. */\nclass A {}', 'List', 'java.util')).toBe('import java.util.List;\n\n/** A. */\nclass A {}');
	});
	test('are not repeated', () => {
		expect(importFor('import java.util.*;\n', 'List', 'java.util')).toBeNull();
		expect(importFor('import java.util.List;\n', 'List', 'java.util')).toBeNull();
	});
	test('give way to another class of the name', () => {
		expect(importFor('import java.awt.List;\n', 'List', 'java.util')).toEqual({ qualified: 'java.util.List' });
	});
	test('work without a line break at the end', () => {
		expect(apply('import java.awt.*;', 'List', 'java.util')).toBe('import java.awt.*;\nimport java.util.List;\n');
	});
});

describe('suggestions', () => {
	const answer = (context: Completions['context'], items: Completions['items'] = []): Completions => ({ start: 0, context, items });
	const find = (list: ReturnType<typeof suggestions>, name: string) => list.filter((s) => s.name === name);

	test('after a dot, only members', () => {
		const list = suggestions(answer('member', [{ name: 'setze', kind: 'method', distance: 0, type: 'void', parameters: [{ name: 'x', type: 'int' }, { name: null, type: 'String' }] }]));
		expect(list).toEqual([{ name: 'setze', label: 'setze(int x, String)', detail: 'void', boost: 50, call: 'arguments' }]);
	});
	test('JDK types with their package, unless the project has one of the name', () => {
		const list = suggestions(answer('expression', [{ name: 'Scanner', kind: 'class', distance: 0, package: '' }]));
		expect(find(list, 'ArrayList')).toMatchObject([{ from: 'java.util' }]);
		expect(find(list, 'String')[0].from).toBeUndefined();
		expect(find(list, 'Scanner')).toHaveLength(1);
		const [utilList, awtList] = find(list, 'List');
		expect(utilList.from).toBe('java.util');
		expect(utilList.boost).toBeGreaterThan(awtList.boost);
	});
	test('a project class from another package is imported', () => {
		const items: Completions['items'] = [{ name: 'Kreis', kind: 'class', distance: 0, package: 'form' }];
		expect(find(suggestions(answer('type', items)), 'Kreis')[0].from).toBe('form');
		expect(find(suggestions(answer('type', items), 'form'), 'Kreis')[0].from).toBeUndefined();
	});
	test('nothing where a new name is written', () => {
		expect(suggestions(answer('none'))).toEqual([]);
	});
	test('the likely ones first, no guessing among those of the JDK', () => {
		const items: Completions['items'] = [
			{ name: 'gibFarbe', kind: 'method', distance: 0, type: 'String', parameters: [] },
			{ name: 'sc', kind: 'variable', distance: 0, type: 'int' }
		];
		const names = (word: string) => matching(suggestions(answer('expression', items)), word).map((s) => s.name);
		expect(names('Sc').slice(0, 2)).toEqual(['Scanner', 'sc']);
		expect(names('Scan')).toEqual(['Scanner']);
		expect(names('s')).toContain('String');
		expect(names('s')).not.toContain('SecurityManager');
		expect(names('farbe')).toEqual(['gibFarbe']);
	});
	test('packages', () => {
		expect(packageParts('java.util.')).toEqual(expect.arrayContaining(['function', 'stream']));
		expect(packageParts('javax.')).toEqual(['swing', 'imageio']);
	});
});

test('Javadoc as text', () => {
	expect(plainDoc('Setzt den {@code Wert} <b>neu</b>.\n\n@param x der Wert\n@return nichts\n@author Ada')).toBe('Setzt den Wert neu.\n\nx: der Wert\n→ nichts');
});
