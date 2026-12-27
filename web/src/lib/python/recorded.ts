import type { RecordedStep, RecordedValue } from '../runtime/runtime';

const BRACKETS: Record<string, [string, string]> = { list: ['[', ']'], tuple: ['(', ')'], set: ['{', '}'], dict: ['{', '}'] };
/** What fits next to a name. */
const WIDTH = 60;

/** A value in one line, as Python writes it, as far as there is space. */
export function brief(value: RecordedValue, objects: RecordedStep['objects'], depth = 0): string {
	if (value.id === undefined) return value.text ?? '';
	const { type, kind, text, elements, length = 0 } = objects[value.id];
	if (text !== undefined) return text;
	if (!elements) return type;
	const [open, close] = BRACKETS[type] ?? [`${type}(${kind === 'map' ? '{' : '['}`, `${kind === 'map' ? '}' : ']'})`];
	if (length === 0) return type === 'set' ? 'set()' : open + close;
	if (depth === 2) return `${open}…${close}`;
	const isMap = kind === 'map';
	const count = isMap ? elements.length / 2 : elements.length;
	let line = '';
	for (let i = 0; i < count; i++) {
		const next = isMap ? `${brief(elements[2 * i], objects, depth + 1)}: ${brief(elements[2 * i + 1], objects, depth + 1)}` : brief(elements[i], objects, depth + 1);
		if (i > 0 && line.length + next.length > WIDTH / (depth + 1)) return `${open}${line}, …${close}`;
		line += (i ? ', ' : '') + next;
	}
	return open + line + (count < length ? ', …' : type === 'tuple' && length === 1 ? ',' : '') + close;
}
