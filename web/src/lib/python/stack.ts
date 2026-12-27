// Python takes long chains of objects apart (a linked list, a deep tree, the
// frames of a deep recursion) by functions that call each other, and stops to
// do so when its stack is getting full. In WebAssembly it only sees the part of
// the stack that is in memory, and these functions hardly use that. So the
// browser's stack was full before, which nothing of Python survives.
// Here every such call is made to take some of the stack that Python sees.

import type { PyodideAPI } from './pyodide';

/** Bytes per call. With what brownie_run.py leaves, that makes 600 calls or more; Chromium has room for over 1000. */
const SHARE = 208;

const i32 = 0x7f;
const section = (id: number, ...bytes: number[]) => [id, bytes.length, ...bytes];
const moved = (instruction: number) => [0x23, 0, 0x41, (SHARE & 0x7f) | 0x80, SHARE >> 7, instruction, 0x24, 0];

/** (func (param …) (result …) sp -= SHARE; f(…); sp += SHARE) */
function around(parameters: number, results: number): WebAssembly.Module {
	const parts = Array.from({ length: parameters }, (_, i) => [0x20, i]).flat();
	const body = [0, ...moved(0x6b), ...parts, 0x10, 0, ...moved(0x6a), 0x0b];
	return new WebAssembly.Module(
		new Uint8Array([
			...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
			...section(1, 1, 0x60, parameters, ...Array(parameters).fill(i32), results, ...Array(results).fill(i32)),
			...section(2, 2, 1, 0x65, 1, 0x66, 0, 0, 1, 0x65, 2, 0x73, 0x70, 3, i32, 1), // e.f, e.sp
			...section(3, 1, 0),
			...section(7, 1, 1, 0x67, 0, 1), // g
			...section(10, 1, body.length, ...body)
		])
	);
}

/** The numbers of the functions that free objects, that describe them, and that compare them. */
export interface Functions {
	free: number[];
	describe: number[];
	compare: number[];
}

export function guardStack(python: PyodideAPI, { free, describe, compare }: Functions) {
	const { wasmTable, ___stack_pointer: sp } = python._module;
	const guard = (functions: number[], module: WebAssembly.Module) => {
		for (const number of functions) wasmTable.set(number, new WebAssembly.Instance(module, { e: { f: wasmTable.get(number), sp } }).exports.g);
	};
	guard(free, around(1, 0));
	guard(describe, around(1, 1));
	guard(compare, around(3, 1));
}
