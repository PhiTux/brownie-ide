// What is used of Pyodide (pyodide.org). It is not part of this program:
// scripts/python.mjs puts it under static/python, from where it is loaded.

export interface Lock {
	packages: Record<string, { name: string; file_name: string; imports: string[]; depends: string[] }>;
}

export interface PyodideAPI {
	FS: {
		writeFile(path: string, data: Uint8Array | string): void;
		readFile(path: string, options?: { encoding: 'utf8' }): Uint8Array | string;
		mkdirTree(path: string): void;
		unlink(path: string): void;
		rmdir(path: string): void;
		analyzePath(path: string): { exists: boolean };
	};
	canvas: { setCanvas2D(canvas: object): void };
	loadedPackages: Record<string, string>;
	loadPackage(names: string[], options: { messageCallback(text: string): void; errorCallback(text: string): void }): Promise<unknown>;
	pyimport(name: string): any;
	unpackArchive(data: ArrayBuffer, format: string, options: { extractDir: string }): void;
	registerJsModule(name: string, module: object): void;
	setInterruptBuffer(buffer: Uint8Array): void;
	_module: { HEAPU8: Uint8Array; wasmTable: WebAssembly.Table; ___stack_pointer: WebAssembly.Global };
	_api: { _skip_unwind_fatal_error: boolean };
}
