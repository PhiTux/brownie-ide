// Methods of superclasses and interfaces that can be written into a class. The
// runtime offers members only within code, so it is asked as if there were a
// method at this place that uses them.

import type { ClassInfo, CompletionItem, Completions, Method } from '../runtime/runtime';
import { importFor, packagesOf, parameterText, plainDoc, type Suggestion } from './completion';
import { analyse, codeOnly, isClassName } from './source';

export interface MemberPlace {
	/** Where the member begins, with what is written of it already: "public void ber". */
	start: number;
	/** The source with a method in which the inherited members can be used, and the place there. */
	probe: string;
	offset: number;
}

const HEAD = /^\s*(?:@Override\s+)?(?:(?:public|protected)\s+)?(?:[\p{L}_$][\p{L}\p{N}_$.]*(?:\s*<[^;{}()]*>)?(?:\s*\[\s*\])*\s+)?$/u;

/** Whether a method can begin at the word before offset: right in the braces of a class. */
export function memberPlace(text: string, offset: number): MemberPlace | null {
	const code = codeOnly(text);
	// In a comment or a string, nothing is left of what is written.
	const [word, left] = [text, code].map((all) => /[\p{L}\p{N}_$]*$/u.exec(all.slice(0, offset))![0]);
	if (word !== left) return null;
	const from = offset - word.length;
	const before = Math.max(code.lastIndexOf(';', from - 1), code.lastIndexOf('{', from - 1), code.lastIndexOf('}', from - 1)) + 1;
	const lead = code.slice(before, from);
	if (from === 0 || !HEAD.test(lead)) return null;
	// Back to the brace that is still open.
	let depth = 0;
	let open = before - 1;
	for (; open >= 0; open--) {
		if (code[open] === '}') depth++;
		else if (code[open] === '{' && --depth < 0) break;
	}
	if (open < 0) return null;
	const head = code.slice(Math.max(code.lastIndexOf(';', open), code.lastIndexOf('{', open - 1), code.lastIndexOf('}', open)) + 1, open);
	const isClass = /(^|[^\p{L}\p{N}_$.])(class|enum|record)\s+[\p{L}_$]/u.test(head) || /\bnew\s+[\p{L}_$][\p{L}\p{N}_$.]*\s*(<[^;{}()]*>)?\s*\([^;{}]*\)\s*$/u.test(head);
	if (!isClass) return null;
	const probe = `${text.slice(0, before)} void $brownie$() { this.${word}`;
	return { start: before + /^\s*/.exec(lead)![0].length, probe: `${probe}\n}${text.slice(offset)}`, offset: probe.length };
}

/** What a subclass needs to know of a method. */
interface Inherited {
	access: 'public ' | 'protected ' | '';
	abstract: boolean;
	/** Where types come from that it uses, by their name. */
	packages: Map<string, string>;
}

/** What to find out about, besides the sources of the project. */
export interface Known {
	sources: Iterable<string>;
	describe(name: string): Promise<ClassInfo>;
}

export async function overrides({ items }: Completions, text: string, known: Known): Promise<Suggestion[]> {
	const sources = [...known.sources].map((source) => ({ source, info: analyse(source) }));
	const found = await Promise.all(
		items
			.filter((item) => item.kind === 'method' && item.distance > 0 && item.owner)
			.map(async (item): Promise<Suggestion | null> => {
				const owner = item.owner!;
				const own = sources.find(({ info }) => info.name === owner) ?? sources.find(({ source }) => declares(source, owner));
				const inherited = own ? ofSource(own.source, owner, item) : await ofLibrary(text, owner, item, known);
				if (!inherited) return null;
				const parameters = named(item);
				const list = parameters.map(({ type, name }) => `${type} ${name}`).join(', ');
				const isVoid = item.type === 'void';
				const call = `super.${item.name}(${parameters.map(({ name }) => name).join(', ')});`;
				const imports = [...new Set([item.type ?? '', ...parameters.map(({ type }) => type)].flatMap((type) => type.match(/(?<![\p{L}\p{N}_$.])\p{Lu}[\p{L}\p{N}_$]*/gu) ?? []))].flatMap((name) => {
					const project = sources.find(({ info }) => info.name === name);
					const from = project ? project.info.package : inherited.packages.get(name) ?? packagesOf(name)[0];
					return from && from !== 'java.lang' && from !== analyse(text).package ? [{ name, from }] : [];
				});
				return {
					name: item.name,
					label: `${item.name}(${parameterText(item).join(', ')})`,
					detail: `${item.type} · ${owner}`,
					boost: inherited.abstract ? 75 : own ? 45 : 5,
					// They have hundreds of them. toString and equals are wanted more often than others.
					...(!own && !inherited.abstract && { jdk: item.distance === 2 ? ('common' as const) : ('other' as const) }),
					...(item.doc && { doc: plainDoc(item.doc) }),
					...(item.deprecated && { deprecated: true }),
					method: { head: `${inherited.access}${item.type} ${item.name}(${list})`, body: inherited.abstract ? '' : isVoid ? call : `return ${call}`, imports }
				};
			})
	);
	return found.filter((suggestion) => suggestion !== null);
}

const declares = (source: string, name: string) => new RegExp(`\\b(class|interface|enum|record)\\s+${name.replaceAll('$', '\\$')}(?![\\p{L}\\p{N}_$])`, 'u').test(codeOnly(source));

/** Java does not know the names of the parameters of its own classes: "ActionEvent e", "int a, int b". */
function named(item: CompletionItem): { type: string; name: string }[] {
	const taken = new Set((item.parameters ?? []).map(({ name }) => name));
	return (item.parameters ?? []).map(({ type, name }) => {
		if (name) return { type, name };
		const words = type.replace(/<.*>/, '').replace(/\W/g, '').match(/\p{Lu}?[\p{Ll}\p{N}]+|\p{Lu}+/gu);
		const base = (words?.at(-1) ?? 'x')[0].toLowerCase();
		let free = base;
		for (let i = 2; taken.has(free); i++) free = base + i;
		taken.add(free);
		return { type, name: free };
	});
}

/** How a method is declared in a source. null: it can't be written again. */
function ofSource(source: string, owner: string, item: CompletionItem): Inherited | null {
	const code = codeOnly(source);
	const escape = (name: string) => name.replaceAll('$', '\\$');
	const from = code.search(new RegExp(`\\b(class|interface|enum|record)\\s+${escape(owner)}(?![\\p{L}\\p{N}_$])`, 'u'));
	const isInterface = code.startsWith('interface', from);
	const count = item.parameters?.length ?? 0;
	const packages = new Map([...code.matchAll(/^[ \t]*import\s+([\w.]+)\.(\w+)\s*;/gm)].map((match) => [match[2], match[1]]));
	for (const match of code.slice(Math.max(0, from)).matchAll(new RegExp(`([^;{}]*[\\p{L}\\p{N}_$>\\]]\\s+)${escape(item.name)}\\s*\\(([^()]*)\\)`, 'gu'))) {
		const [, lead, parameters] = match;
		const words = lead.replace(/@[\w.]+(\([^)]*\))?/g, ' ').trim().split(/\s+/);
		if (/[=(.]/.test(lead.replace(/@[\w.]+(\([^)]*\))?/g, '').replace(/\w\.\w/g, '')) || ['return', 'new', 'throw', 'else'].includes(words.at(-1)!)) continue;
		if ((parameters.trim() ? parameters.replace(/<[^()]*>/g, '').split(',').length : 0) !== count) continue;
		if (words.includes('final') || words.includes('static') || words.includes('private') || /^</.test(words.find((word) => !isModifier(word)) ?? '')) return null;
		return {
			access: isInterface || words.includes('public') ? 'public ' : words.includes('protected') ? 'protected ' : '',
			abstract: words.includes('abstract') || (isInterface && !words.includes('default')),
			packages
		};
	}
	// Such as the methods that Java adds to a record.
	return null;
}
const isModifier = (word: string) => !isClassName(word) && /^[a-z]+$/.test(word) && !['void', 'int', 'double', 'boolean', 'char', 'long', 'float', 'short', 'byte'].includes(word);

async function ofLibrary(text: string, owner: string, item: CompletionItem, known: Known): Promise<Inherited | null> {
	const count = item.parameters?.length ?? 0;
	const simple = (type: string) => type.replace(/<.*>/, '').replace(/.*[.$]/, '');
	const imported = new RegExp(`^[ \\t]*import\\s+([\\w.]+)\\.${owner.replaceAll('$', '\\$')}\\s*;`, 'm').exec(text)?.[1];
	for (const from of [...(imported ? [imported] : []), ...packagesOf(owner)]) {
		const info = await known.describe(`${from}.${owner}`).catch(() => null);
		const candidates = info?.methods.filter((method) => method.name === item.name && method.parameters.length === count) ?? [];
		const same = (method: Method) => method.parameters.every(({ type }, i) => simple(type) === simple(item.parameters![i].type.replace('...', '[]')));
		const method = candidates.find(same) ?? candidates[0];
		if (!method) continue;
		const { modifiers } = method;
		if (['final', 'static', 'private'].some((modifier) => modifiers.includes(modifier))) return null;
		const packages = new Map<string, string>();
		for (const type of [method.returnType, ...method.parameters.map((parameter) => parameter.type)]) {
			const at = type.lastIndexOf('.');
			if (at > 0) packages.set(type.slice(at + 1).replace(/\[\]/g, ''), type.slice(0, at));
		}
		return { access: modifiers.includes('public') ? 'public ' : 'protected ', abstract: modifiers.includes('abstract'), packages };
	}
	return null;
}

/** The code with a method in place of what was written of it, and what is to be selected then. from, to: what it replaces. */
export function writeMethod(code: string, from: number, to: number, { head, body, imports }: NonNullable<Suggestion['method']>): { changes: { from: number; to?: number; insert: string }[]; cursor: number } {
	const indent = /[ \t]*$/.exec(code.slice(code.lastIndexOf('\n', from - 1) + 1, from))![0];
	const before = `@Override\n${indent}${head} {\n${indent}    ${body}`;
	const changes: { from: number; to?: number; insert: string }[] = [{ from, to, insert: `${before}\n${indent}}` }];
	// One after the other, since the second may come after the first.
	let top = code.slice(0, from);
	for (const { name, from: origin } of imports) {
		const added = importFor(top, name, origin);
		if (added && 'at' in added) top = top.slice(0, added.at) + added.text + top.slice(added.at);
	}
	const more = top.length - from;
	if (more > 0) {
		let at = 0;
		while (at < from && top[at] === code[at]) at++;
		changes.unshift({ from: at, insert: top.slice(at, at + more) });
	}
	return { changes, cursor: from + more + before.length };
}
