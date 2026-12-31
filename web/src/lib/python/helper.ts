// The page's side of what helps while one types.

import type { HelpRequest } from './helper.worker';
import { place } from './runtime';

export interface PythonItem {
	name: string;
	kind: string;
}

export interface PythonMistake {
	line: number;
	column: number;
	/** 0: to the end of the line. */
	end: number;
	message: string;
	/** Raised by the program itself. */
	own?: boolean;
}

export interface PythonHint {
	start: number;
	active: number;
	signatures: { name: string; parameters: string[]; open?: boolean; doc?: string }[];
}

/** The modules that a file asks for, roughly: it may be half written. */
export function importsOf(text: string): string[] {
	const names = new Set<string>();
	for (const [, from, several] of text.matchAll(/^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+([\w., \t]+))/gm)) {
		for (const name of from ? [from] : several.split(',')) {
			const top = name.trim().split(/[.\s]/)[0];
			if (top) names.add(top);
		}
	}
	return [...names];
}

export class Helper {
	#worker: Worker | null = null;
	#waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
	#number = 0;
	#files = new Map<string, string>();
	#started: Promise<unknown> | null = null;
	/** Of each kind, only the last question is asked: the others are out of date by then. */
	#asked: Record<string, number> = {};
	#answering: Promise<unknown> = Promise.resolve();
	#closed = false;

	constructor(private readonly sources: () => Map<string, string>) {}

	get started(): boolean {
		return this.#started !== null;
	}

	#ask(request: HelpRequest): Promise<any> {
		const id = this.#number++;
		const answer = new Promise((resolve, reject) => this.#waiting.set(id, { resolve, reject }));
		this.#worker!.postMessage({ id, request });
		return answer;
	}

	#fail(message: string) {
		const waiting = [...this.#waiting.values()];
		this.#waiting.clear();
		this.#worker?.terminate();
		this.#worker = this.#started = null;
		this.#files.clear();
		for (const { reject } of waiting) reject(new Error(message));
	}

	start(): Promise<unknown> {
		if (this.#closed) return Promise.reject(new Error('closed'));
		if (this.#started) return this.#started;
		this.#worker = new Worker(new URL('./helper.worker.ts', import.meta.url), { type: 'module' });
		this.#worker.onmessage = ({ data }: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
			const waiting = this.#waiting.get(data.id);
			this.#waiting.delete(data.id);
			if (data.error === undefined) waiting?.resolve(data.value);
			else waiting?.reject(new Error(data.error));
		};
		this.#worker.onerror = (event) => this.#fail(event.message);
		return (this.#started = this.#ask({ type: 'start', ...place() }));
	}

	async #sync(path?: string, text?: string) {
		const wanted = this.sources();
		// Not the open file, whose text comes with each question.
		const changed = Object.fromEntries([...wanted].filter(([p, t]) => p !== path && this.#files.get(p) !== t));
		const removed = [...this.#files.keys()].filter((p) => !wanted.has(p));
		const imports = [...new Set([...wanted.values(), text ?? ''].flatMap(importsOf))];
		const key = imports.sort().join();
		if (!removed.length && !Object.keys(changed).length && key === this.#imports) return;
		this.#imports = key;
		for (const p of removed) this.#files.delete(p);
		for (const [p, t] of Object.entries(changed)) this.#files.set(p, t);
		await this.#ask({ type: 'files', changed, removed, imports });
	}
	#imports = '';

	/** null: something newer was asked meanwhile, or there is no answer. */
	async #question<T>(request: HelpRequest & { path: string }): Promise<T | null> {
		const { type } = request;
		const number = (this.#asked[type] = (this.#asked[type] ?? 0) + 1);
		try {
			await this.start();
			await this.#answering;
			if (number !== this.#asked[type]) return null;
			const answer = this.#sync(request.path, 'text' in request ? request.text : '').then(() => this.#ask(request));
			this.#answering = answer.catch(() => {});
			return (await answer) as T;
		} catch (error) {
			if (!this.#closed) console.warn(error);
			return null;
		}
	}

	complete = (path: string, text: string, offset: number) => this.#question<{ start: number; items: PythonItem[] }>({ type: 'complete', path, text, offset });
	hint = (path: string, text: string, offset: number) => this.#question<PythonHint>({ type: 'hint', path, text, offset });
	describe = (path: string, text: string, offset: number, name: string) => this.#question<string>({ type: 'describe', path, text, offset, name });
	/** undefined: not known, as something newer was asked. */
	async check(path: string, text: string): Promise<PythonMistake | null | undefined> {
		const number = (this.#asked.check ?? 0) + 1;
		const answer = await this.#question<PythonMistake>({ type: 'check', path, text });
		return number === this.#asked.check ? answer : undefined;
	}
	async format(text: string): Promise<string> {
		await this.start();
		return this.#ask({ type: 'format', text });
	}

	close() {
		this.#closed = true;
		this.#worker?.terminate();
		this.#waiting.clear();
	}
}
