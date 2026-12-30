import type { CompletionItem, Completions } from '../runtime/runtime';
import jdk from './jdk-types.json';

/** A suggestion, independent of the editor. */
export interface Suggestion {
	/** What is typed to find it, and inserted. */
	name: string;
	/** What is shown. */
	label: string;
	/** Its type, or the package it comes from. */
	detail: string;
	/** The more likely ones have more. */
	boost: number;
	/** One of the many of the JDK, shown only for the beginning of its name. */
	jdk?: 'common' | 'other';
	/** Whether parentheses follow, and if the cursor belongs between them. */
	call?: 'empty' | 'arguments';
	/** The package to import it from. */
	from?: string;
	doc?: string;
	deprecated?: boolean;
	/** A method of a superclass or an interface, to be written into the class. */
	method?: { head: string; body: string; imports: { name: string; from: string }[] };
}

const packages = Object.entries(jdk).map(([name, types]) => ({ name, types: types.split(' ') }));

/** The packages of the JDK with a type of this name, the more usual ones first. */
export const packagesOf = (name: string) => packages.filter(({ types }) => types.includes(name)).map((p) => p.name);

const STATEMENTS = 'if else for while do switch case default break continue return new this super true false null try catch finally throw final var instanceof';
const TYPES = 'int double boolean char long float short byte';
const MEMBERS = 'public private protected static final abstract void class interface enum record extends implements';
const KEYWORDS: Partial<Record<Completions['context'], string>> = { expression: `${STATEMENTS} ${TYPES}`, new: TYPES, type: TYPES, body: `${MEMBERS} ${TYPES}` };
const ANNOTATIONS = ['Override', 'Deprecated', 'FunctionalInterface', 'SuppressWarnings', 'SafeVarargs'];

// What pupils use. A single letter already offers these.
const COMMON = new Set(
	'String Math System Integer Double Boolean Character Object Thread Runnable Exception RuntimeException IllegalArgumentException Comparable StringBuilder Scanner Random ArrayList List LinkedList Map HashMap Set HashSet TreeMap Arrays Collections Iterator Stack Queue ArrayDeque LocalDate LocalTime LocalDateTime File FileReader FileWriter BufferedReader BufferedWriter IOException JFrame JPanel JButton JLabel JTextField JTextArea JOptionPane JCheckBox JComboBox JSlider SwingUtilities Timer ImageIcon Color Graphics Graphics2D Font Dimension BorderLayout FlowLayout GridLayout Point ActionListener ActionEvent MouseListener MouseEvent MouseAdapter KeyListener KeyEvent KeyAdapter BufferedImage'.split(' ')
);

/** "setze(int x, String name)", also where the names are unknown. */
export function parameterText(item: CompletionItem): string[] {
	return (item.parameters ?? []).map((p) => (p.name ? `${p.type} ${p.name}` : p.type));
}

export function suggestions({ context, items }: Completions, ownPackage = ''): Suggestion[] {
	if (context === 'none') return [];
	const out: Suggestion[] = items
		// An abstract class has no "new", except with a body of its own.
		.filter((item) => context !== 'annotation' || item.kind === 'annotation')
		.map((item) => {
			const isMethod = item.kind === 'method';
			const variable = item.kind === 'variable';
			const foreign = item.package !== undefined && item.package !== ownPackage && item.package !== '';
			return {
				name: item.name,
				label: isMethod ? `${item.name}(${parameterText(item).join(', ')})` : item.name,
				detail: item.type ?? (foreign ? item.package! : ''),
				boost: (variable ? 60 : 50) - Math.min(item.distance, 4) * 12 - (item.deprecated ? 30 : 0) - (item.kind === 'keyword' ? 20 : 0) - (context === 'new' && item.abstract ? 20 : 0),
				...(isMethod && { call: item.parameters?.length ? ('arguments' as const) : ('empty' as const) }),
				...(foreign && { from: item.package }),
				...(item.doc && { doc: plainDoc(item.doc) }),
				...(item.deprecated && { deprecated: true })
			};
		});
	for (const name of (KEYWORDS[context] ?? '').split(' ').filter(Boolean)) out.push({ name, label: name, detail: '', boost: 20 });
	if (context === 'annotation') for (const name of ANNOTATIONS) out.push({ name, label: name, detail: '', boost: 0 });
	if (context === 'expression') out.push({ name: 'System.out.println', label: 'System.out.println()', detail: '', boost: 10, call: 'arguments' });
	if (context === 'package') for (const name of ['java', 'javax']) out.push({ name, label: name, detail: '', boost: 0 });
	if (['expression', 'new', 'type', 'body'].includes(context)) {
		const known = new Set(items.map((item) => item.name));
		packages.forEach(({ name: from, types }, i) => {
			for (const name of types) {
				if (!known.has(name)) out.push({ name, label: name, detail: from, boost: -i, jdk: COMMON.has(name) ? 'common' : 'other', ...(from !== 'java.lang' && { from }) });
			}
		});
	}
	return out;
}

/** Those that fit the word so far, the best first. */
export function matching(all: Suggestion[], word: string): Suggestion[] {
	const lower = word.toLowerCase();
	const score = ({ name, boost, jdk }: Suggestion): number | null => {
		const common = jdk === 'common' ? 40 : 0;
		if (!word) return jdk === 'other' ? null : boost;
		if (name.startsWith(word)) return jdk === 'other' && word.length < 2 ? null : 240 + boost + common;
		if (name.toLowerCase().startsWith(lower)) return jdk === 'other' && word.length < 2 ? null : 200 + boost + common;
		// "farbe" also finds gibFarbe.
		return !jdk && word.length > 1 && name.toLowerCase().includes(lower) ? boost : null;
	};
	return all
		.map((suggestion) => ({ suggestion, score: score(suggestion) }))
		.filter((entry): entry is { suggestion: Suggestion; score: number } => entry.score !== null)
		.sort((a, b) => b.score - a.score || a.suggestion.name.localeCompare(b.suggestion.name) || a.suggestion.label.length - b.suggestion.label.length)
		.slice(0, 100)
		.map(({ suggestion }) => suggestion);
}

/** The parts of package names that can follow "import java." */
export function packageParts(prefix: string): string[] {
	const parts = packages.filter(({ name }) => name.startsWith(prefix)).map(({ name }) => name.slice(prefix.length).split('.')[0]);
	return [...new Set(parts)].filter(Boolean);
}

/**
 * What to add so that name from a package can be used: the text of the
 * import and where it goes; or the full name to write, if another class of
 * that name is imported already.
 */
export function importFor(code: string, name: string, from: string): { at: number; text: string } | { qualified: string } | null {
	let at = -1;
	for (const match of code.matchAll(/^[ \t]*import\s+(static\s+)?([\p{L}\p{N}_$.]+(?:\.\*)?)\s*;[^\n]*(\n|$)/gmu)) {
		if (/^[ \t]*(public |abstract |final )*(class|interface|enum|record)\b/m.test(code.slice(0, match.index))) break;
		at = match.index + match[0].length;
		if (match[1]) continue;
		if (match[2] === `${from}.*` || match[2] === `${from}.${name}`) return null;
		if (match[2].endsWith(`.${name}`)) return { qualified: `${from}.${name}` };
	}
	const text = `import ${from}.${name};\n`;
	if (at >= 0) return { at, text: code[at - 1] === '\n' ? text : '\n' + text };
	const declared = /^[ \t]*package\s+[\p{L}\p{N}_$.]+\s*;[^\n]*(\n|$)/mu.exec(code);
	if (declared) return { at: declared.index + declared[0].length, text: '\n' + text };
	return { at: 0, text: text + (/^\s*\n/.test(code) ? '' : '\n') };
}

/** Javadoc as text. */
export function plainDoc(doc: string): string {
	return doc
		.replace(/\{@\w+\s+([^}]*)\}/g, '$1')
		.replace(/<\/?[a-zA-Z][^>]*>/g, '')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&')
		.replace(/^[ \t]*@param\s+(\S+)[ \t]*/gm, '$1: ')
		.replace(/^[ \t]*@return\s+/gm, '→ ')
		.replace(/^[ \t]*@(author|version|since|see)\b.*$/gm, '')
		.replace(/^[ \t]+/gm, '')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}
