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

export type ArgumentProblem = 'empty' | 'string' | 'integer' | 'range' | 'long' | 'number' | 'comma' | 'double' | 'float' | 'boolean' | 'char' | 'array' | 'object';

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

/** An iPad types quotes that Java doesn't know. */
export function straighten(text: string): string {
	if (!text.includes('"')) text = text.replace(/[“”„]/g, '"');
	return /["']/.test(text) ? text : text.replace(/[‘’‚]/g, "'");
}

const INTEGER = /^[+-]?(0|[1-9](_*\d)*)(l?)$/i;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?([df]?)$/i;

/**
 * Reads what the user typed for a parameter, which has to be as in Java.
 * objects are the names on the object bench. Only for byte and short, which
 * have no literals, a cast is not asked for.
 */
export function parseArgument(input: string, type: string, objects: Map<string, number>): Argument {
	const text = input.trim();
	const object = objects.get(text);
	const boxed = BOXES[type];
	const primitive = boxed ?? type;

	if (text === '') throw new ArgumentError('empty');
	if (!boxed && (primitive in RANGES || /^(double|float|boolean|char)$/.test(primitive))) return literal(text, primitive, false);
	if (text === 'null') return null;
	if (object !== undefined) return { id: object };
	if (boxed) return literal(text, primitive, true);
	if (type === 'java.lang.String') {
		const string = quoted(text, '"');
		if (string === null) throw new ArgumentError('string');
		return string;
	}
	if (type.endsWith('[]')) {
		const inner = /^(?:new\s+[^{}()]+\[\s*\]\s*)?\{([^]*)\}$/.exec(text);
		if (!inner) throw new ArgumentError('array');
		return splitList(inner[1]).map((part) => parseArgument(part, type.slice(0, -2), objects));
	}
	// Object, Comparable, Number: whatever the literal is.
	if (/^java\.lang\.(Object|Comparable|Number|CharSequence)$/.test(type)) {
		if (!type.endsWith('Number')) {
			const string = quoted(text, '"');
			if (string !== null) return string;
		}
		if (/Object|Comparable/.test(type) && (text === 'true' || text === 'false')) return text === 'true';
		if (!type.endsWith('CharSequence')) {
			if (INTEGER.test(text)) return literal(text, 'int', false);
			if (/^[+-]?[\d.]/.test(text)) return literal(text, 'double', false);
		}
	}
	throw new ArgumentError('object');
}

/** exact: for a box, Java does not make a double of an int. */
function literal(text: string, type: string, exact: boolean): number | bigint | boolean | string {
	if (type === 'boolean') {
		if (text === 'true' || text === 'false') return text === 'true';
		throw new ArgumentError('boolean');
	}
	if (type === 'char') {
		const char = quoted(text, "'");
		if (char?.length !== 1) throw new ArgumentError('char');
		return char;
	}
	const integer = INTEGER.exec(text);
	if (type in RANGES) {
		if (!integer || (integer[3] && type !== 'long')) throw new ArgumentError('integer');
		const value = BigInt(text.replace(/[+_l]/gi, ''));
		const within = ([min, max]: [bigint, bigint]) => value >= min && value <= max;
		if (!within(RANGES[type])) throw new ArgumentError('range');
		if (type !== 'long') return Number(value);
		if (!integer[3] && (exact || !within(RANGES.int))) throw new ArgumentError('long');
		return value;
	}
	if (/^[+-]?\d+,\d+[df]?$/i.test(text)) throw new ArgumentError('comma');
	const decimal = DECIMAL.exec(text);
	if (!decimal) throw new ArgumentError('number');
	const suffix = decimal[3].toLowerCase();
	const whole = /^[+-]?\d+$/.test(text);
	if (type === 'float' && suffix !== 'f' && (exact || !whole)) throw new ArgumentError('float');
	if (type === 'double' && exact && (whole || suffix === 'f')) throw new ArgumentError('double');
	return Number(suffix ? text.slice(0, -1) : text);
}

/** An argument that was read, as it has to be in Java: arrays and some numbers need more there. */
export function writeArgument(input: string, type: string, value: unknown): string {
	const text = input.trim();
	if (Array.isArray(value) && text.startsWith('{')) return `new ${shortType(type)} ${text}`;
	const primitive = BOXES[type] ?? type;
	return typeof value === 'number' && (primitive === 'byte' || primitive === 'short') ? `(${primitive}) ${text}` : text;
}

function quoted(text: string, quote: string): string | null {
	const inside = quote === '"' ? /^"((?:[^"\\\n]|\\(?:[btnfrs0"'\\]|u[0-9a-f]{4}))*)"$/i : /^'([^'\\\n]|\\(?:[btnfrs0"'\\]|u[0-9a-f]{4}))'$/i;
	const found = inside.exec(text);
	if (!found) return null;
	return found[1].replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (_, code, char) => {
		if (code) return String.fromCharCode(parseInt(code, 16));
		return { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', s: ' ', '0': '\0' }[char as string] ?? char;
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
