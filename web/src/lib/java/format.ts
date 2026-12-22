// Lays out Java code: indentation, and the spaces between tokens. It works
// on tokens and not on a syntax tree, so that code with mistakes can be
// formatted too, and it changes nothing but white space. Where lines are
// broken is left to the author.

export interface Edit {
	from: number;
	to: number;
	insert: string;
}

type Type = 'word' | 'number' | 'string' | 'line-comment' | 'comment' | 'op';

interface Token {
	type: Type;
	text: string;
	from: number;
	to: number;
	/** Line breaks between the previous token and this one. */
	breaks: number;
	/** What an operator is here, if that is not clear from its text. */
	role?: 'generic-open' | 'generic-close' | 'unary' | 'postfix' | 'label' | 'cast';
	/** The end of "<String>" in "List.<String>of()". */
	tight?: boolean;
}

const TOKEN =
	/(\/\/[^\n]*)|(\/\*[^]*?(?:\*\/|$))|("""[^]*?(?:(?<!\\)"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(non-sealed\b|[\p{L}_$][\p{L}\p{N}_$]*)|(0[bB][01_]+[lL]?|0[xX][\p{N}a-fA-F_.]+(?:[pP][+-]?\d+)?[lLfFdD]?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?[lLfFdD]?)|(\.\.\.|->|::|\+\+|--|&&|\|\||<<=|<<|[+\-*/%&|^!=<]=|[^\s])/gu;
const TYPES: Type[] = ['line-comment', 'comment', 'string', 'word', 'number', 'op'];

const INDENT = 4;
const BEFORE_PARENTHESIS = new Set('if for while switch catch try synchronized return else assert throw case do finally yield when instanceof extends implements throws'.split(' '));
const PRIMITIVES = new Set('int long short byte char float double boolean'.split(' '));
const MODIFIERS = new Set('public private protected static final abstract default synchronized native strictfp return'.split(' '));
/** After these, "+" and "-" are signs. */
const BEFORE_VALUE = new Set('return case yield throw assert else do'.split(' '));

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let end = 0;
	for (const match of source.matchAll(TOKEN)) {
		const type = TYPES[match.slice(1).findIndex((group) => group !== undefined)];
		const breaks = source.slice(end, match.index).split('\n').length - 1;
		const text = type === 'line-comment' ? match[0].trimEnd() : match[0];
		end = match.index + text.length;
		tokens.push({ type, text, from: match.index, to: end, breaks });
	}
	return tokens;
}

const isComment = (token: Token | undefined) => token?.type === 'comment' || token?.type === 'line-comment';

/** Finds out what "<", ">", "-", ":" and ")" are, and joins ">" to ">>=". */
function classify(all: Token[]): Token[] {
	const code = all.filter((token) => !isComment(token));
	code.forEach((token, i) => {
		if (token.text !== '<' || token.role) return;
		const before = code[i - 1];
		if (!before || !(/^\p{Lu}/u.test(before.text) || before.text === '.' || before.text === '::' || MODIFIERS.has(before.text) || [';', '{', '}'].includes(before.text) || before.role === 'generic-close')) return;
		let depth = 0;
		const inside: Token[] = [];
		for (let j = i; j < code.length; j++) {
			const t = code[j];
			if (t.text === '<') inside.push(t), depth++;
			else if (t.text === '>') inside.push(t), depth--;
			else if (t.type !== 'word' && !['.', ',', '?', '&', '[', ']', '@'].includes(t.text)) return;
			if (depth === 0) break;
		}
		if (depth !== 0) return;
		for (const t of inside) t.role = t.text === '<' ? 'generic-open' : 'generic-close';
		inside.at(-1)!.tight = ['.', '::'].includes(before.text);
	});
	// ">>" and ">=" were read one by one, as they may close generic types.
	const joined: Token[] = [];
	for (const token of all) {
		const last = joined.at(-1);
		if (last && !last.role && !token.role && /^>+$/.test(last.text) && last.to === token.from && ['>', '=', '=='].includes(token.text) && (last.text + token.text).length <= 4) {
			joined[joined.length - 1] = { ...last, text: last.text + token.text, to: token.to };
		} else joined.push(token);
	}

	const open: { text: string; at: number; ternaries: number; isFor: boolean }[] = [{ text: '', at: -1, ternaries: 0, isFor: false }];
	const tokens = joined.filter((token) => !isComment(token));
	tokens.forEach((token, i) => {
		const before = tokens[i - 1];
		const next = tokens[i + 1];
		const top = open.at(-1)!;
		const { text } = token;
		if (token.type !== 'op') return;
		if ('([{'.includes(text)) open.push({ text, at: i, ternaries: 0, isFor: before?.text === 'for' });
		else if (')]}'.includes(text)) {
			if (open.length > 1) open.pop();
			if (text === ')' && next && top.text === '(' && isCast(tokens.slice(top.at + 1, i), next, tokens[top.at - 1])) token.role = 'cast';
		} else if (text === ';') top.ternaries = 0;
		else if (text === '?' && !inGenerics(tokens, i)) top.ternaries++;
		else if (text === ':') {
			if (top.ternaries > 0) top.ternaries--;
			else if (!top.isFor && !startsWith(tokens, i, 'assert')) token.role = 'label';
		} else if (['+', '-', '!', '~', '++', '--'].includes(text)) {
			const afterValue = before && (before.type === 'number' || before.type === 'string' || (before.type === 'word' && !BEFORE_VALUE.has(before.text)) || (')]'.includes(before.text) && before.role !== 'cast') || before.role === 'postfix');
			if (!afterValue || text === '!' || text === '~') token.role = 'unary';
			else if (text.length === 2) token.role = 'postfix';
		}
	});
	return joined;
}

function inGenerics(tokens: Token[], i: number): boolean {
	const before = tokens[i - 1];
	return before?.role === 'generic-open' || (before?.text === ',' && tokens[i + 1]?.role === 'generic-close') || ((before?.text === ',' || before?.type === 'word') && ['extends', 'super'].includes(tokens[i + 1]?.text));
}

function startsWith(tokens: Token[], i: number, word: string): boolean {
	while (i > 0 && ![';', '{', '}'].includes(tokens[i - 1].text)) i--;
	return tokens[i].text === word;
}

function isCast(inside: Token[], next: Token, before: Token | undefined): boolean {
	if (inside.length === 0) return false;
	// "f(a)" is a call, "return (a)" is not.
	if (before?.type === 'word' && !BEFORE_VALUE.has(before.text)) return false;
	if (before && (before.role === 'generic-close' || (')]'.includes(before.text) && before.role !== 'cast'))) return false;
	if (!inside.every((t) => t.type === 'word' || t.role?.startsWith('generic') || ['.', '[', ']', ',', '?', '&'].includes(t.text))) return false;
	if (PRIMITIVES.has(inside[0].text)) return true;
	return /^\p{Lu}/u.test(inside.at(-1)!.text.replace(/^[\]>]$/, 'X')) && (next.type === 'word' ? !['instanceof'].includes(next.text) : next.type !== 'op' || ['(', '!', '~'].includes(next.text));
}

/** The white space between two tokens in a line. */
function gap(a: Token, b: Token, original: string): string {
	if (b.type === 'line-comment' || isComment(a) || isComment(b)) return original || (a.text === '(' || b.text === ')' || b.text === ',' ? '' : ' ');
	const x = a.text;
	const y = b.text;
	if (y === ';' || y === ',' || y === ')' || y === ']' || x === '(' || x === '[') return '';
	if (x === '{' && y === '}') return '';
	if (x === '{' || y === '}') return original && ' ';
	if (y === '{') return x === ']' ? original && ' ' : x === '@' ? '' : ' ';
	if (x === ',' || x === ';') return ' ';
	if (x === '.' || y === '.' || x === '::' || y === '::' || x === '@' || y === '...') return '';
	if (a.role === 'unary') return b.role === 'unary' && x.at(-1) === y[0] ? ' ' : '';
	if (b.role === 'postfix' || b.role === 'label') return '';
	if (b.role === 'generic-open') return a.type === 'word' && !MODIFIERS.has(x) ? '' : ' ';
	if (a.role === 'generic-open' || b.role === 'generic-close') return '';
	if (a.role === 'generic-close') return b.type === 'word' && a.tight ? '' : ['(', '['].includes(y) ? '' : ' ';
	if (y === '[') return x === '=' || x === 'return' ? ' ' : '';
	if (y === '(') {
		if (a.type === 'word') return BEFORE_PARENTHESIS.has(x) ? ' ' : '';
		return x === ')' && a.role !== 'cast' ? '' : ' ';
	}
	return ' ';
}

interface Control {
	kind: string;
	indent: number;
}

interface Frame {
	open: string;
	/** Of what is inside. */
	indent: number;
	/** Of the closing bracket. */
	close: number;
	kind: 'block' | 'switch' | 'enum' | 'list';
	/** For parentheses: the statement they are the head of. */
	head: string | null;
	inCase: boolean;
	fresh: boolean;
	/** Of the line in which the present statement starts. */
	statement: number;
	first: string;
	/** "if", "else", "for", … without braces whose body follows. */
	controls: Control[];
	/** Those of the statement before, to which an "else" may belong. */
	ended: Control[];
	afterBlock: boolean;
	words: Set<string>;
}

function frame(open: string, indent: number, close: number, kind: Frame['kind'] = 'block', head: string | null = null): Frame {
	return { open, indent, close, kind, head, inCase: false, fresh: true, statement: indent, first: '', controls: [], ended: [], afterBlock: false, words: new Set() };
}

/** The changes that format the code. */
export function format(source: string): Edit[] {
	const tokens = classify(tokenize(source));
	const edits: Edit[] = [];
	const change = (from: number, to: number, insert: string) => {
		if (source.slice(from, to) !== insert) edits.push({ from, to, insert });
	};
	const stack: Frame[] = [frame('', 0, 0)];
	let lineIndent = 0;
	let before: Token | undefined;

	const end = (f: Frame) => {
		f.ended = f.controls;
		f.controls = [];
		f.fresh = true;
		f.afterBlock = false;
		f.words.clear();
	};
	const plain = (f: Frame) => f.controls.at(-1) ? f.controls.at(-1)!.indent + INDENT : f.indent + (f.inCase ? INDENT : 0);

	tokens.forEach((token, i) => {
		const previous = tokens[i - 1];
		const { text } = token;
		let top = stack.at(-1)!;

		// A "}" ends the statement, unless this goes on with it.
		if (!isComment(token) && top.afterBlock) {
			if (token.type === 'op' && !['{', '}', '@', '<', '('].includes(text)) top.afterBlock = false;
			else end(top);
		}

		const newLine = !previous || token.breaks > 0;
		if (newLine) {
			let indent: number;
			let n = i;
			while (isComment(tokens[n])) n++;
			const word = tokens[n]?.text ?? '';
			if (text === '}' || text === ')' || text === ']') indent = top.close;
			else if (top.open === '(' || top.open === '[') indent = top.indent;
			else if (top.kind === 'switch' && (top.fresh || isComment(token)) && (word === 'case' || (word === 'default' && top.controls.length === 0))) indent = top.indent;
			else if (isComment(token) && (word === '}' || top.afterBlock)) indent = plain({ ...top, controls: [] });
			else if (top.fresh) {
				const ifs = top.ended.findLast((c) => c.kind === 'if');
				const loops = top.ended.findLast((c) => c.kind === 'do');
				if (word === 'else' && ifs && !isComment(token)) indent = ifs.indent;
				else if (word === 'while' && loops && !isComment(token)) indent = loops.indent;
				else if (text === '{' && top.controls.length) indent = top.controls.at(-1)!.indent;
				else indent = plain(top);
			} else if (text === '{') indent = top.statement;
			else indent = top.statement + 2 * INDENT;
			lineIndent = indent;
			const start = previous ? previous.to : 0;
			change(start, token.from, (previous ? '\n'.repeat(Math.min(token.breaks, 2)) : '') + ' '.repeat(indent));
			if (token.type === 'comment') indentComment(source, token, indent, change);
		} else change(previous.to, token.from, gap(previous, token, source.slice(previous.to, token.from)));
		if (isComment(token)) return;

		// ---- what this token means for the lines that follow ----

		const starts = top.fresh && !'})]'.includes(text);
		if (starts && top.open !== '(' && top.open !== '[') {
			if (text === 'else') {
				const at = top.ended.findLastIndex((c) => c.kind === 'if');
				top.controls = at < 0 ? [] : top.ended.slice(0, at);
				top.statement = at < 0 ? lineIndent : top.ended[at].indent;
				top.controls.push({ kind: 'else', indent: top.statement });
				before = token;
				return;
			}
			let kind = text;
			if (text === 'while') {
				const at = top.ended.findLastIndex((c) => c.kind === 'do');
				if (at >= 0) {
					top.controls = top.ended.slice(0, at);
					kind = 'end of do';
				}
			}
			// "else if" is one step, not two.
			if (text === 'if' && before?.text === 'else' && !newLine) {
				top.statement = top.controls.pop()!.indent;
			} else if (text !== '{') top.statement = lineIndent;
			top.ended = [];
			if (text === 'do') {
				top.controls.push({ kind: 'do', indent: top.statement });
				before = token;
				return;
			}
			if (text !== '{') {
				top.first = kind;
				top.fresh = false;
			}
		}
		if (token.type === 'word') top.words.add(text);

		if (text === '(' || text === '[') {
			const head = text === '(' && top.open !== '(' && before?.text === top.first && ['if', 'for', 'while'].includes(top.first) ? top.first : null;
			stack.push(frame(text, lineIndent + 2 * INDENT, lineIndent, 'list', head));
		} else if (text === '{') {
			const inside = top.open === '(' || top.open === '[';
			const own = inside ? lineIndent : top.fresh ? (top.controls.at(-1)?.indent ?? lineIndent) : top.statement;
			const list = before && ['=', ']', ',', '{', '('].includes(before.text) && !(before.text === '{' && top.kind !== 'list') && !top.fresh;
			const kind = list || (before?.text === '{' && top.kind === 'list') || (before?.text === ',' && top.kind === 'list') ? 'list' : top.words.has('switch') && before?.text === ')' ? 'switch' : top.words.has('enum') ? 'enum' : 'block';
			top.fresh = false;
			stack.push(frame('{', own + INDENT, own, kind));
		} else if (text === ')' || text === ']' || text === '}') {
			if (stack.length > 1) {
				stack.pop();
				const closed = top;
				top = stack.at(-1)!;
				if (text === '}') top.afterBlock = top.open !== '(' && top.open !== '[' && top.kind !== 'list';
				else if (closed.head && text === ')') {
					top.controls.push({ kind: closed.head, indent: top.statement });
					top.fresh = true;
					top.words.clear();
				} else if (top.first === '@' && tokens[i + 1]?.breaks) top.fresh = true;
			}
		} else if (text === ';' && top.open !== '(') {
			if (top.kind === 'enum') top.kind = 'block';
			end(top);
		} else if (text === ',' && (top.kind === 'enum' || top.kind === 'list')) top.fresh = true;
		else if (token.role === 'label' && top.open !== '(') {
			if (top.kind === 'switch' && ['case', 'default'].includes(top.first)) top.inCase = true;
			end(top);
		} else if (token.type === 'word' && top.first === '@' && tokens[i + 1]?.breaks && annotationEnds(tokens, i)) top.fresh = true;
		before = token;
	});
	const last = tokens.at(-1);
	change(last?.to ?? 0, source.length, !last || last.text.endsWith('\n') ? '' : '\n');
	return edits;
}

/** Whether the word at i is the whole of "@a.b.Name" up to here. */
function annotationEnds(tokens: Token[], i: number): boolean {
	while (i > 1 && tokens[i - 1].text === '.') i -= 2;
	return tokens[i - 1]?.text === '@';
}

/** The lines of a comment move along with its first one. */
function indentComment(source: string, token: Token, indent: number, change: (from: number, to: number, insert: string) => void) {
	const lines = [...token.text.matchAll(/\n([ \t]*)([^\n]*)/g)];
	const stars = lines.every((line) => line[2].startsWith('*'));
	const old = columns(source.slice(source.lastIndexOf('\n', token.from - 1) + 1, token.from));
	for (const line of lines) {
		const from = token.from + line.index + 1;
		const blank = line[2].trim() === '';
		const width = blank ? 0 : stars ? indent + 1 : Math.max(0, columns(line[1]) - old + indent);
		change(from, from + line[1].length, ' '.repeat(width));
	}
}

const columns = (space: string) => [...space].reduce((width, c) => (c === '\t' ? width + INDENT - (width % INDENT) : width + 1), 0);

export function apply(source: string, edits: Edit[]): string {
	let result = '';
	let at = 0;
	for (const { from, to, insert } of edits) {
		result += source.slice(at, from) + insert;
		at = to;
	}
	return result + source.slice(at);
}
