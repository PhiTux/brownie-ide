// What the diagram needs to know of a source file, without the compiler, so
// that it follows the typing. It has to cope with code that is not finished.

export type Kind = 'class' | 'abstract' | 'interface' | 'enum' | 'record' | 'annotation';

export interface SourceInfo {
	package: string;
	/** The first top-level type, and whether it is public. */
	name: string | null;
	isPublic: boolean;
	kind: Kind;
	extends: string[];
	implements: string[];
	/** Every identifier in the code, for "uses" arrows. */
	words: Set<string>;
	isTest: boolean;
	/** Whether there is a main that Java can start. */
	hasMain: boolean;
}

export const TOKEN = /[\p{L}_$][\p{L}\p{N}_$]*|\.\.\.|[{}()<>;,.@]/gu;
const MAIN = /(?<!\bprivate\b[^;{}()]*)\bvoid\s+main\s*\(\s*(?:(?:final\s+)?(?:java\s*\.\s*lang\s*\.\s*)?String\s*(?:(?:\[\s*\]|\.\.\.)\s*[\p{L}\p{N}_$]+|[\p{L}\p{N}_$]+\s*\[\s*\])\s*)?\)/u;
const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

const KEYWORDS = new Set(
	('abstract assert boolean break byte case catch char class const continue default do double else enum extends final ' +
		'finally float for goto if implements import instanceof int interface long native new package private protected ' +
		'public return short static strictfp super switch synchronized this throw throws transient try void volatile ' +
		'while true false null _').split(' ')
);

export function isClassName(name: string): boolean {
	return IDENTIFIER.test(name) && !KEYWORDS.has(name);
}

/** The code with comments, strings and characters blanked. Same length. */
export function codeOnly(source: string): string {
	return source.replace(
		/\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)|"""[^]*?(?:(?<!\\)"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g,
		(match) => match.replace(/[^\n]/g, ' ')
	);
}

export function analyse(source: string): SourceInfo {
	const code = codeOnly(source);
	const tokens = code.match(TOKEN) ?? [];
	const info: SourceInfo = {
		package: '',
		name: null,
		isPublic: false,
		kind: 'class',
		extends: [],
		implements: [],
		words: new Set(tokens.filter((t) => IDENTIFIER.test(t) && !KEYWORDS.has(t))),
		isTest: /@(?:[\w.]*\.)?(?:Test|ParameterizedTest|RepeatedTest)\b/.test(code),
		hasMain: MAIN.test(code)
	};
	let depth = 0;
	let modifiers: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t === '{' || t === '(') depth++;
		else if (t === '}' || t === ')') depth = Math.max(0, depth - 1);
		if (depth > 0) continue;
		if (t === ';' || t === '}') modifiers = [];
		else if (t === 'package') {
			while (tokens[++i] && tokens[i] !== ';') info.package += tokens[i];
		} else if (t === 'public' || t === 'abstract') modifiers.push(t);
		else if (isTypeStart(tokens, i)) {
			const isPublic = modifiers.includes('public');
			// A public type names the file, wherever it stands.
			if (info.name === null || (isPublic && !info.isPublic)) {
				const kind = t === 'class' && modifiers.includes('abstract') ? 'abstract' : t === 'interface' && tokens[i - 1] === '@' ? 'annotation' : (t as Kind);
				Object.assign(info, { name: tokens[i + 1], isPublic, kind, ...supertypes(tokens, i + 2) });
			}
			modifiers = [];
		}
	}
	return info;
}

export function isTypeStart(tokens: string[], i: number): boolean {
	const next = tokens[i + 1];
	if (!next || !isClassName(next)) return false;
	if (tokens[i] === 'record') return tokens[i + 2] === '(' || tokens[i + 2] === '<';
	return ['class', 'interface', 'enum'].includes(tokens[i]);
}

function supertypes(tokens: string[], start: number): Pick<SourceInfo, 'extends' | 'implements'> {
	const result = { extends: [] as string[], implements: [] as string[] };
	let list: string[] | null = null;
	let nesting = 0;
	for (let i = start; i < tokens.length && tokens[i] !== '{'; i++) {
		const t = tokens[i];
		if (t === '<' || t === '(') nesting++;
		else if (t === '>' || t === ')') nesting--;
		else if (nesting > 0) continue;
		else if (t === 'extends' || t === 'implements') list = result[t];
		else if (t === 'permits') list = null;
		else if (list && IDENTIFIER.test(t)) {
			if (tokens[i - 1] === '.') list[list.length - 1] = t; // java.util.List: the last part
			else list.push(t);
		}
	}
	return result;
}

/** Where an identifier stands in the code, not in comments and strings. */
export function identifierPlaces(source: string, name: string): number[] {
	const words = codeOnly(source).matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu);
	return [...words].filter((word) => word[0] === name).map((word) => word.index);
}

export interface Arrow {
	from: string;
	to: string;
	type: 'extends' | 'implements' | 'uses';
}

/** The arrows between files. A supertype gets no "uses" arrow on top. */
export function arrows(sources: Map<string, SourceInfo>): Arrow[] {
	const byName = new Map<string, string[]>();
	for (const [path, info] of sources) {
		const name = info.name ?? className(path);
		byName.set(name, [...(byName.get(name) ?? []), path]);
	}
	const find = (name: string, info: SourceInfo) => {
		const candidates = byName.get(name);
		return candidates?.find((path) => sources.get(path)!.package === info.package) ?? candidates?.[0];
	};
	const result: Arrow[] = [];
	for (const [from, info] of sources) {
		const seen = new Set([from]);
		const add = (names: Iterable<string>, type: Arrow['type']) => {
			for (const name of names) {
				const to = find(name, info);
				if (!to || seen.has(to)) continue;
				seen.add(to);
				result.push({ from, to, type });
			}
		};
		add(info.extends, 'extends');
		add(info.implements, 'implements');
		add(info.words, 'uses');
	}
	return result;
}

/** "util/Liste.java" → "Liste" */
export function className(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1).replace(/\.java$/, '');
}

export function binaryName(path: string, info: SourceInfo): string {
	const name = info.name ?? className(path);
	return info.package ? `${info.package}.${name}` : name;
}

export function template(name: string, kind: Kind | 'test', packageName = ''): string {
	const head = packageName ? `package ${packageName};\n\n` : '';
	switch (kind) {
		case 'test':
			return `${head}import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

public class ${name} {

    @Test
    @DisplayName("")
    void test1() {
        assertEquals(4, 2 + 2, "Tipp");
    }
}
`;
		case 'interface':
			return `${head}public interface ${name} {\n\n}\n`;
		case 'enum':
			return `${head}public enum ${name} {\n\n}\n`;
		case 'record':
			return `${head}public record ${name}() {\n\n}\n`;
		case 'abstract':
			return `${head}public abstract class ${name} {\n\n}\n`;
		default:
			return `${head}public class ${name} {\n\n    public ${name}() {\n\n    }\n}\n`;
	}
}
