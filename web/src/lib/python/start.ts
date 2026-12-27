// Starts Pyodide and finds packages. The files that every project needs are
// part of this app, the others come from where `packages` says.

import type { Lock, PyodideAPI } from './pyodide';

export interface Place {
	/** The directory with Pyodide, and what makes browsers fetch it again after a change. */
	base: string;
	version: string;
	/** Where the packages are that are not in base. */
	packages: string;
}

let lock: Lock;

export async function startPyodide({ base, version, packages }: Place, onProgress: (share: number) => void = () => {}): Promise<PyodideAPI> {
	const query = `?v=${version}`;
	const get = async <T>(name: string): Promise<T> => {
		const response = await fetch(base + name + query);
		if (!response.ok) throw new Error(`${name}: ${response.status}`);
		return response.json();
	};
	const [found, here] = await Promise.all([get<Lock>('pyodide-lock.json'), get<{ files: Record<string, number> }>('files.json')]);
	lock = found;
	// The names of packages have their versions in them, and Pyodide wants nothing after them.
	for (const entry of Object.values(lock.packages)) entry.file_name = entry.file_name in here.files ? base + entry.file_name : packages + entry.file_name;

	// Its own files, with the version in their addresses and counted while they come.
	const large = ['pyodide.asm.wasm', 'python_stdlib.zip'];
	const total = large.reduce((sum, name) => sum + here.files[name], 0);
	let loaded = 0;
	const usual = globalThis.fetch;
	globalThis.fetch = async (what, options) => {
		const url = String(what instanceof Request ? what.url : what);
		if (!url.startsWith(base) || url.includes('?')) return usual(what, options);
		const response = await usual(url + query, options);
		if (!large.includes(url.slice(base.length)) || !response.body) return response;
		const counting = new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				onProgress(Math.min(0.99, (loaded += chunk.length) / total));
				controller.enqueue(chunk);
			}
		});
		return new Response(response.body.pipeThrough(counting), { status: response.status, headers: { 'Content-Type': response.headers.get('Content-Type') ?? '' } });
	};
	try {
		const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs${query}`);
		const python: PyodideAPI = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: packages });
		onProgress(1);
		// SDL ends a function of its own this way.
		python._api._skip_unwind_fatal_error = true;
		return python;
	} finally {
		globalThis.fetch = usual;
	}
}

let byImport: Map<string, string> | undefined;

/** The packages of these modules, as far as Pyodide has them. */
export function packagesOf(modules: string[]): string[] {
	if (!byImport) {
		byImport = new Map();
		for (const [key, entry] of Object.entries(lock.packages)) {
			if (key.endsWith('-tests')) continue;
			for (const name of entry.imports) if (!byImport.has(name)) byImport.set(name, key);
		}
	}
	return [...new Set(modules.map((name) => byImport!.get(name)).filter((name) => name !== undefined))];
}

/** Loads what is not there yet. Returns what could not be loaded. */
export async function loadPackages(python: PyodideAPI, modules: string[], onLoading: (names: string[]) => void = () => {}): Promise<string[]> {
	const wanted = packagesOf(modules).filter((name) => !(lock.packages[name].name in python.loadedPackages));
	if (wanted.length === 0) return [];
	onLoading(wanted);
	try {
		await python.loadPackage(wanted, { messageCallback() {}, errorCallback: console.warn });
	} catch (error) {
		console.warn(error);
	}
	return wanted.filter((name) => !(lock.packages[name].name in python.loadedPackages));
}
