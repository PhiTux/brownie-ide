// How the debugger writes what is of Python.

import type { Traces } from '../debugger.svelte';
import { m } from '../paraglide/messages';
import { brief } from './recorded';

export const pythonTraces: Traces = {
	method: (_, name) => (name ? `${name}()` : m.python_module()),
	type: (name) => name,
	brief,
	statics: (name) => (name.endsWith('.py') ? m.python_globals({ name }) : m.python_statics({ name })),
	windows: null,
	active: m.python_functions,
	over: m.python_over,
	out: m.python_out
};
