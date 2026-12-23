// Writes into the source code of a class that it extends or implements another.

import { analyse, binaryName, className, codeOnly, isTypeStart, TOKEN, type SourceInfo } from './source';

export type InheritProblem = 'same' | 'not-possible' | 'cycle' | 'unfinished' | 'package';

interface Clause {
	/** Of its first supertype. */
	start: number;
	end: number;
}

/** Where the first line of the type has its supertypes, or null if it is not finished. */
function headOf(source: string, info: SourceInfo): { end: number; extends?: Clause; implements?: Clause } | null {
	const tokens = [...codeOnly(source).matchAll(TOKEN)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));
	const texts = tokens.map((token) => token.text);
	let depth = 0;
	for (let i = 0; i < tokens.length; i++) {
		if ('{('.includes(texts[i])) depth++;
		else if ('})'.includes(texts[i])) depth = Math.max(0, depth - 1);
		if (depth > 0 || texts[i + 1] !== info.name || !isTypeStart(texts, i)) continue;
		let nesting = 0;
		const head: { end: number; extends?: Clause; implements?: Clause } = { end: tokens[i + 1].end };
		let clause: Clause | undefined;
		let permits = false;
		for (const { text, start, end } of tokens.slice(i + 2)) {
			if (nesting === 0) {
				if (text === '{') return head;
				if (text === ';' || text === '}') return null;
				if (text === 'extends' || text === 'implements') {
					clause = head[text] = { start: -1, end };
					head.end = end;
					continue;
				}
				if (text === 'permits') permits = true;
			}
			if (permits) continue;
			if (text === '<' || text === '(') nesting++;
			else if (text === '>' || text === ')') nesting--;
			if (clause) {
				if (clause.start < 0) clause.start = start;
				clause.end = end;
			}
			head.end = end;
		}
		return null;
	}
	return null;
}

/** The source of the class sub, changed to inherit from the class above. Both by their paths. */
export function inherit(sources: Map<string, string>, sub: string, above: string): { text: string } | { problem: InheritProblem } {
	if (sub === above) return { problem: 'same' };
	const infos = new Map([...sources].map(([path, text]) => [path, analyse(text)]));
	const [lower, upper] = [infos.get(sub), infos.get(above)];
	if (!lower || !upper) return { problem: 'unfinished' };
	const isClass = (info: SourceInfo) => info.kind === 'class' || info.kind === 'abstract';
	const toInterface = upper.kind === 'interface';
	if (lower.kind === 'annotation' || !(toInterface || (isClass(upper) && isClass(lower)))) return { problem: 'not-possible' };

	const nameOf = (path: string) => infos.get(path)!.name ?? className(path);
	const parents = (path: string) => {
		const info = infos.get(path)!;
		return [...info.extends, ...info.implements].flatMap((name) => [...infos.keys()].filter((other) => nameOf(other) === name));
	};
	const seen = new Set<string>();
	const reaches = (path: string): boolean => {
		if (path === sub) return true;
		if (seen.has(path)) return false;
		seen.add(path);
		return parents(path).some(reaches);
	};
	if (reaches(above)) return { problem: 'cycle' };

	const source = sources.get(sub)!;
	const head = headOf(source, lower);
	if (!head) return { problem: 'unfinished' };
	if (lower.package !== upper.package && !upper.package) return { problem: 'package' };
	const name = lower.package === upper.package ? nameOf(above) : binaryName(above, upper);
	const put = (from: number, to: number, text: string) => ({ text: source.slice(0, from) + text + source.slice(to) });

	const word = toInterface && lower.kind !== 'interface' ? 'implements' : 'extends';
	const clause = head[word];
	if (lower[word].includes(nameOf(above))) return { text: source };
	if (clause && clause.start >= 0) {
		// Only one class can be the superclass, so another takes its place.
		return toInterface ? put(clause.end, clause.end, `, ${name}`) : put(clause.start, clause.end, name);
	}
	if (clause) return put(clause.end, clause.end, ` ${name}`);
	if (word === 'extends' && head.implements) {
		const at = codeOnly(source).lastIndexOf('implements', head.implements.start < 0 ? head.implements.end : head.implements.start);
		return put(at, at, `extends ${name} `);
	}
	return put(head.end, head.end, ` ${word} ${name}`);
}
