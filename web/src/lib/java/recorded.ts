// What was recorded of a run, as the user reads it.

import type { RecordedStep, RecordedValue } from '../runtime/runtime';
import type { OutputEntry } from '../workspace.svelte';
import { formatValue, shortType } from './values';

/** What is written for a value in one line. */
export function brief(value: RecordedValue, objects: RecordedStep['objects']): string {
	if (value.id === undefined) return formatValue({ type: value.type ?? '', value: value.value });
	const object = objects[value.id];
	if (object.text !== undefined) return object.text;
	if (object.type === 'lambda') return 'Lambda';
	const type = shortType(object.type);
	if (object.length === undefined) return type;
	return type.endsWith('[]') ? type.replace('[]', `[${object.length}]`) : `${type} (${object.length})`;
}

/**
 * Where in the output begins what was printed only after a step: for each
 * entry that has such a part, the place in its text. output: how many bytes
 * had been printed to file descriptors 1 and 2 by then.
 */
export function laterOutput(entries: OutputEntry[], begin: number, output: [number, number], atEnd: boolean): Map<number, number> {
	const later = new Map<number, number>();
	const left = { 1: output[0], 2: output[1] };
	const encoder = new TextEncoder();
	let reached = true;
	for (const { key, text, fd, kind } of entries) {
		if (key <= begin) continue;
		if (!fd) {
			// An input belongs to what was printed before it, and the rest is about the end.
			if (kind === 'input' ? !reached : !atEnd) later.set(key, 0);
			continue;
		}
		const bytes = encoder.encode(text);
		if (bytes.length > left[fd]) {
			later.set(key, new TextDecoder().decode(bytes.subarray(0, left[fd])).length);
			reached = false;
		}
		left[fd] = Math.max(0, left[fd] - bytes.length);
	}
	return later;
}
