// Java types and values as the user reads and types them.

/** What the runtime reports: a value, or an object it keeps under an id. */
export interface JavaValue {
	type: string;
	value?: string | number | boolean | null;
	id?: number;
	length?: number;
}

/** "java.util.List<java.lang.String>" → "List<String>" */
export function shortType(type: string): string {
	return type.replace(/(?:[\p{L}_$][\p{L}\p{N}_$]*\.)+(?=[\p{L}_$])/gu, '').replaceAll('$', '.');
}

export function isObject(value: JavaValue): boolean {
	return value.id !== undefined;
}

export function formatValue(v: JavaValue): string {
	if (isObject(v)) return v.length === undefined ? shortType(v.type) : shortType(v.type).replace('[]', `[${v.length}]`);
	if (v.value === null || v.value === undefined) return 'null';
	if (v.type === 'java.lang.String') return `"${escape(String(v.value), '"')}"`;
	if (v.type === 'char' || v.type === 'java.lang.Character') return `'${escape(String(v.value), "'")}'`;
	if (/^(double|float|java\.lang\.(Double|Float))$/.test(v.type) && typeof v.value === 'number') {
		return Number.isInteger(v.value) && Math.abs(v.value) < 1e7 ? v.value.toFixed(1) : String(v.value);
	}
	return String(v.value);
}

function escape(text: string, quote: string): string {
	const names: Record<string, string> = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\\': '\\\\', [quote]: '\\' + quote };
	return text.replace(/[\n\t\r\\"']/g, (c) => names[c] ?? c);
}

export type Argument = number | string | boolean | null | bigint | { id: number } | Argument[];

export type ArgumentProblem = 'empty' | 'integer' | 'range' | 'number' | 'boolean' | 'char' | 'array' | 'object';

export class ArgumentError extends Error {
	constructor(readonly problem: ArgumentProblem) {
		super(problem);
	}
}

const RANGES: Record<string, [bigint, bigint]> = {
	byte: [-128n, 127n],
	short: [-32768n, 32767n],
	int: [-(2n ** 31n), 2n ** 31n - 1n],
	long: [-(2n ** 63n), 2n ** 63n - 1n]
};
const BOXES: Record<string, string> = {
	'java.lang.Byte': 'byte',
	'java.lang.Short': 'short',
	'java.lang.Integer': 'int',
	'java.lang.Long': 'long',
	'java.lang.Float': 'float',
	'java.lang.Double': 'double',
	'java.lang.Boolean': 'boolean',
	'java.lang.Character': 'char'
};

/**
 * Reads what the user typed for a parameter. objects are the names on the
 * object bench. Text needs no quotes, so that beginners are not held up;
 * with quotes it is always text, and never the object of that name.
 */
export function parseArgument(input: string, type: string, objects: Map<string, number>): Argument {
	const text = input.trim();
	const object = objects.get(text);
	const boxed = BOXES[type];
	const primitive = boxed ?? type;

	if (type === 'java.lang.String') {
		if (object !== undefined) return { id: object };
		if (text === 'null') return null;
		return quoted(text, '"') ?? input;
	}
	if (text === '') throw new ArgumentError('empty');
	if (primitive in RANGES) {
		if (boxed && text === 'null') return null;
		if (boxed && object !== undefined) return { id: object };
		const digits = text.replaceAll('_', '').replace(/l$/i, '');
		if (!/^[+-]?\d+$/.test(digits)) throw new ArgumentError('integer');
		const value = BigInt(digits.replace(/^\+/, ''));
		const [min, max] = RANGES[primitive];
		if (value < min || value > max) throw new ArgumentError('range');
		return primitive === 'long' ? value : Number(value);
	}
	if (primitive === 'double' || primitive === 'float') {
		if (boxed && text === 'null') return null;
		if (boxed && object !== undefined) return { id: object };
		return decimal(text);
	}
	if (primitive === 'boolean') {
		if (boxed && text === 'null') return null;
		if (text === 'true') return true;
		if (text === 'false') return false;
		throw new ArgumentError('boolean');
	}
	if (primitive === 'char') {
		if (boxed && text === 'null') return null;
		const char = quoted(text, "'") ?? text;
		if (char.length !== 1) throw new ArgumentError('char');
		return char;
	}
	if (text === 'null') return null;
	if (object !== undefined) return { id: object };
	if (type.endsWith('[]')) {
		const inner = /^\{([^]*)\}$/.exec(text) ?? /^\[([^]*)\]$/.exec(text);
		if (!inner) throw new ArgumentError('array');
		return splitList(inner[1]).map((part) => parseArgument(part, type.slice(0, -2), objects));
	}
	// Object, Comparable, Number: whatever the literal is.
	if (/^java\.lang\.(Object|Comparable|Number|CharSequence)$/.test(type)) {
		const string = quoted(text, '"');
		if (string !== null) return string;
		if (text === 'true' || text === 'false') return text === 'true';
		if (/^[+-]?\d+$/.test(text)) return parseArgument(text, 'int', objects);
		if (/^[+-]?[\d.]/.test(text)) return decimal(text);
	}
	throw new ArgumentError('object');
}

/** An argument as it has to be in Java. The user may leave out quotes and the like. */
export function writeArgument(input: string, type: string, value: unknown): string {
	const text = input.trim();
	if (value === null) return 'null';
	if (type.endsWith('[]') && Array.isArray(value)) return `new ${shortType(type)} ${writeArray(text, type, value)}`;
	if (typeof value === 'object') return text; // the name of an object
	const primitive = BOXES[type] ?? type;
	if (typeof value === 'string') return formatValue({ type: primitive === 'char' ? 'char' : 'java.lang.String', value });
	if (primitive in RANGES) {
		if (primitive === 'byte' || primitive === 'short') return `(${primitive}) ${value}`;
		const [min, max] = RANGES.int;
		return `${value}${primitive === 'long' && (type !== 'long' || BigInt(value as bigint) < min || BigInt(value as bigint) > max) ? 'L' : ''}`;
	}
	if (typeof value !== 'number') return String(value);
	const number = text.replace(',', '.');
	if (primitive === 'float') return /f$/i.test(number) || (type === 'float' && /^[+-]?\d+$/.test(number)) ? number : `${number.replace(/d$/i, '')}f`;
	return type === 'java.lang.Double' && /^[+-]?\d+$/.test(number) ? `${number}.0` : number;
}

function writeArray(text: string, type: string, values: unknown[]): string {
	const inner = type.slice(0, -2);
	const parts = splitList(text.slice(1, -1)).map((part, i) => (Array.isArray(values[i]) ? writeArray(part, inner, values[i]) : writeArgument(part, inner, values[i])));
	return `{${parts.join(', ')}}`;
}

function decimal(text: string): number {
	// A comma as in German is what many type at first.
	const number = text.replace(/^([+-]?\d+),(\d+)$/, '$1.$2').replace(/(?<=[\d.])[df]$/i, '');
	if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(number)) throw new ArgumentError('number');
	return Number(number);
}

function quoted(text: string, quote: string): string | null {
	if (text.length < 2 || text[0] !== quote || text.at(-1) !== quote) return null;
	return text.slice(1, -1).replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (_, code, char) => {
		if (code) return String.fromCharCode(parseInt(code, 16));
		return { n: '\n', t: '\t', r: '\r', '0': '\0' }[char as string] ?? char;
	});
}

/** Splits at commas outside of quotes and nested braces. */
function splitList(text: string): string[] {
	const parts: string[] = [];
	let part = '';
	let nesting = 0;
	for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[^]/g)) {
		if (token === ',' && nesting === 0) {
			parts.push(part.trim());
			part = '';
			continue;
		}
		if (token === '{' || token === '[') nesting++;
		if (token === '}' || token === ']') nesting--;
		part += token;
	}
	if (part.trim() !== '' || parts.length > 0) parts.push(part.trim());
	return parts;
}
