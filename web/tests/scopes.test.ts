import { java } from '@codemirror/lang-java';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, it } from 'vitest';
import { scopesIn } from '../src/lib/ui/scopes';

const scopes = (doc: string) => {
	const state = EditorState.create({ doc, extensions: java() });
	ensureSyntaxTree(state, doc.length, 5000);
	return scopesIn(state, 0, doc.length).map(({ kind, from, to, closed, depth }) => `${depth} ${kind} ${state.doc.lineAt(from).number}-${state.doc.lineAt(to).number}${doc[from - 1] === '{' && (!closed || doc[to] === '}') ? '' : ' wrong'}`);
};

it('each class, method, loop and choice is a scope', () => {
	expect(
		scopes(`public class A {
	private int[] zahlen = {1, 2};
	public A() {
		for (int z : zahlen) {
			if (z > 1) {
				z++;
			} else if (z < 0) {
				z--;
			} else {
				z = 0;
			}
		}
	}
	int b(int x)
	{
		while (x > 0) x--;
		try { x++; } catch (Exception e) {
			x = 1;
		}
		switch (x) {
			case 1: { x = 2; }
		}
		return x;
	}
}
interface B { }`)
	).toEqual(['0 class 1-25', '1 method 3-13', '2 loop 4-12', '3 choice 5-7', '3 choice 7-9', '3 choice 9-11', '1 method 15-24', '2 other 17-17', '2 other 17-19', '2 choice 20-22', '3 other 21-21', '0 class 26-26']);
});

it('copes with unfinished code', () => {
	expect(scopes('class A {\n  void b() {\n    if (true) {\n')).toEqual(['0 class 1-4', '1 method 2-4', '2 choice 3-4']);
	expect(scopes('')).toEqual([]);
});
