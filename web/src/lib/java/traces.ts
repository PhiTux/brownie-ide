// How the debugger writes what is of Java.

import type { Traces } from '../debugger.svelte';
import { m } from '../paraglide/messages';
import { brief } from './recorded';
import { shortType } from './values';

/** How a method is called in the list: "Konto.einzahlen", "new Konto". */
export function methodName(type: string, method: string): string {
	const name = shortType(type);
	if (method === '<init>') return `new ${name}`;
	if (method === '<clinit>') return m.debug_loading({ name });
	const lambda = /^lambda\$(.+)\$\d+$/.exec(method);
	if (lambda) return m.debug_lambda({ name: `${name}.${lambda[1]}` });
	return `${name}.${method}`;
}

export const javaTraces: Traces = {
	method: methodName,
	type: shortType,
	brief,
	statics: (name) => m.debug_statics({ name: shortType(name) }),
	windows: /\bimport\s+(static\s+)?(javax\.swing|java\.awt|javafx)\b/,
	active: m.debug_methods,
	over: m.debug_over,
	out: m.debug_out
};
