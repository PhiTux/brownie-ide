// The Java runtime (github.com/PhiTux/browser-jvm). Its scripts are not part
// of this program: scripts/runtime.mjs puts them under static/runtime, and
// they are loaded into the page from there.

import { asset } from '$app/paths';
import type { JavaValue } from '../java/values';
import version from './version.json';

export interface Diagnostic {
	kind: 'error' | 'warning' | 'note';
	file: string | null;
	line: number;
	column: number;
	start: number;
	end: number;
	code: string;
	message: string;
}

export interface Parameter {
	name: string;
	type: string;
	genericType: string;
}

export interface Executable {
	name: string;
	signature: string;
	modifiers: string[];
	varArgs: boolean;
	parameters: Parameter[];
}

export interface Method extends Executable {
	returnType: string;
	genericReturnType: string;
}

export interface ClassInfo {
	name: string;
	kind: string;
	modifiers: string[];
	superclass: string | null;
	interfaces: string[];
	constructors: Executable[];
	methods: Method[];
}

export interface Field {
	name: string;
	type: string;
	genericType: string;
	modifiers: string[];
	declaringClass: string;
	value: JavaValue;
}

export interface Inspection {
	type: string;
	id?: number;
	length?: number;
	fields?: Field[];
	elements?: JavaValue[];
}

export interface JavaException {
	type: string;
	message: string | null;
	frames: { class: string; method: string; file: string | null; line: number }[];
	trace: string;
}

export interface SessionError extends Error {
	code: string;
	exception?: JavaException;
	exitCode?: number;
}

/** Something that can be written at a place in the code. */
export interface CompletionItem {
	name: string;
	kind: 'method' | 'constructor' | 'field' | 'constant' | 'variable' | 'class' | 'interface' | 'enum' | 'record' | 'annotation' | 'typeParameter' | 'package' | 'keyword';
	/** The larger, the farther away it is declared. */
	distance: number;
	type?: string;
	parameters?: { name: string | null; type: string }[];
	owner?: string;
	package?: string;
	abstract?: boolean;
	deprecated?: boolean;
	doc?: string;
}

export interface Completions {
	/** Where the word begins that an item replaces. */
	start: number;
	/** What fits besides the items. */
	context: 'expression' | 'new' | 'type' | 'body' | 'annotation' | 'package' | 'member' | 'none';
	items: CompletionItem[];
}

export interface CallHint {
	start: number;
	active: number;
	signatures: CompletionItem[];
}

/** A run that was recorded, or is being so. */
export interface Recording {
	/** Lines that have run, one after the other. */
	steps: number;
	/** Why it has ended; null: it has not. After a limit, the program went on without it. */
	end: 'finished' | 'steps' | 'time' | 'values' | null;
	/** How many methods were active at each step. */
	depth: number[];
	/** Whether older steps were given up, since there is only room for so many. */
	dropped?: boolean;
}

/** A value, or an object of the same step. */
export interface RecordedValue {
	type?: string;
	value?: string | number | boolean | null;
	/** Of Python: how it is written. */
	text?: string;
	id?: number;
}

export interface RecordedVariable extends RecordedValue {
	name: string;
	/** Its type in the code. */
	declared: string;
	changed?: boolean;
}

export interface RecordedObject {
	type: string;
	kind: 'object' | 'array' | 'list' | 'map' | 'text' | 'other';
	fields?: RecordedVariable[];
	length?: number;
	/** Of a map: key, value, key, … */
	elements?: RecordedValue[];
	/** Which of the elements. */
	changed?: number[];
	text?: string;
}

/** What there was right before a line ran. */
export interface RecordedStep {
	/** The active methods, innermost first. */
	frames: { class: string; method: string; file: string | null; line: number; variables: RecordedVariable[] }[];
	statics: { type: string; fields: RecordedVariable[] }[];
	objects: Record<string, RecordedObject>;
	/** How many bytes the program had printed, and how many as errors. */
	output: [number, number];
}

/** By binary name. */
export type ClassFiles = Record<string, Uint8Array>;

export interface Session {
	complete(sources: Record<string, string>, file: string, offset: number): Promise<Completions>;
	parameters(sources: Record<string, string>, file: string, offset: number): Promise<CallHint | null>;
	compile(sources: Record<string, string>, options?: { options?: string[] }): Promise<{ success: boolean; diagnostics: Diagnostic[]; classFiles: ClassFiles }>;
	loadClasses(classFiles: ClassFiles): Promise<unknown>;
	/** Starts another JVM with these JARs. The classes stay, the objects do not. */
	setLibraries(libraries: Record<string, Uint8Array>): Promise<void>;
	/** In the directory where the project's code runs. */
	writeFile(path: string, data: Uint8Array | string): Promise<void>;
	deleteFile(path: string): Promise<void>;
	describeClass(name: string): Promise<ClassInfo>;
	construct(name: string, args: unknown[], options: { signature: string }): Promise<JavaValue>;
	invoke(target: string | { id: number }, method: string, args: unknown[]): Promise<JavaValue>;
	inspect(target: string | { id: number }, options?: { offset?: number; limit?: number }): Promise<Inspection>;
	release(object: { id: number }): Promise<void>;
	reset(): Promise<void>;
	stop(): Promise<{ restarted: boolean }>;
	/** Records each call from now on, or no longer. All objects are gone after it. */
	record(on: boolean): Promise<void>;
	recording(): Promise<Recording>;
	recordedStep(step: number): Promise<RecordedStep>;
	input(text: string): Promise<void>;
	endInput(): Promise<void>;
	close(): void;
}

export interface WindowInfo {
	id: number;
	title: string;
	visible: boolean;
}

interface Launch {
	jvmOptions: string[];
	libraries: [name: string, data: Uint8Array][];
	onMessage: (message: { type: string; text?: string }) => void;
}

export interface Runtime {
	/** Starts a JVM of a session. */
	launch: (options: Launch) => object;
}

declare global {
	// eslint-disable-next-line no-var
	var JavaSession: {
		start(options: {
			runtime: Runtime;
			jvmOptions?: string[];
			libraries?: Record<string, Uint8Array>;
			files?: Record<string, Uint8Array | string>;
			windows?: unknown;
			onOutput?: (fd: number, bytes: Uint8Array) => void;
			onRestart?: (info: { reason: string; message: string; exitCode?: number }) => void;
		}): Promise<Session>;
	};
	var JavaWindows: new (options: { container?: HTMLElement; onChange?: (windows: WindowInfo[]) => void }) => object;
	var loadRuntime: (options: { base: string; query: string; onProgress?: (loaded: number, total: number) => void }) => Promise<Runtime>;
}

const query = `?v=${version.id}`;
const base = () => new URL(asset('runtime/session.js'), location.href).href.replace(/session\.js$/, '');

function script(name: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const element = document.createElement('script');
		element.src = base() + name + query;
		element.onload = () => resolve();
		element.onerror = () => reject(new Error(`${name} could not be loaded`));
		document.head.append(element);
	});
}

let loading: Promise<Runtime> | null = null;
let progress = 0;
const listeners = new Set<(share: number) => void>();

/** Loads the JDK once for the page. onProgress gets a share from 0 to 1. */
export function getRuntime(onProgress: (share: number) => void): Promise<Runtime> {
	listeners.add(onProgress);
	onProgress(progress);
	loading ??= (async () => {
		await Promise.all([script('session.js'), script('windows.js')]);
		return loadRuntime({
			base: base(),
			query,
			onProgress: (loaded, total) => {
				progress = total ? Math.min(1, loaded / total) : 0;
				listeners.forEach((listener) => listener(progress));
			}
		});
	})();
	loading.catch(() => (loading = null)); // the next project tries again
	return loading.finally(() => listeners.delete(onProgress));
}
