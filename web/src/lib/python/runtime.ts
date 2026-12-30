// Python for the page: starts the worker, gives it the files of the project
// and passes on what comes from it.

import { asset } from '$app/paths';
import { createShared, INPUT, Messages, Picture, Ring, signal, type DebugWish, type Shared, type WindowEvent } from './shared';
import { Speaker } from './speaker';
import type { Answer, Ended, Mistake, Request } from './worker';
import type { Place } from './start';
import version from './version.json';

export type { Ended, Mistake };

export interface PythonEvents {
	onLoading(share: number): void;
	onOutput(fd: number, bytes: Uint8Array): void;
	/** Packages that are being loaded; none: no longer. */
	onPackages(names: string[]): void;
	onPackagesFailed(names: string[]): void;
	/** Whether the program waits for a line. */
	onWaiting(on: boolean): void;
	/** A window was opened, or has another size now; null: it was closed. */
	onWindow(picture: Picture | null): void;
	onCaption(text: string): void;
	onCursor(name: string): void;
	/** A picture (PNG). One with the same slot, if that is not negative, is a newer version of it. */
	onImage(data: Uint8Array, title: string, slot: number): void;
	/** The program waits for the user in the debugger. recording: as brownie_recorder.py describes it. */
	onPaused(recording: string): void;
	/** Where the points of the debugger really are, by file. */
	onPoints(points: Record<string, number[]>): void;
	/** Python was started again, so everything that was in it is gone. */
	onRestart(reason: 'stopped' | 'crashed'): void;
}

/** What of a project a program can read. */
export type Files = Map<string, string | Uint8Array>;

/** The run was ended together with Python. */
export class Restarted extends Error {}

/** Of the worker for the program, and of the one that helps while typing. */
export function place(): Place {
	const base = new URL(asset('python/files.json'), location.href).href.replace(/files\.json$/, '');
	// The server passes the packages on, so that nobody else learns who uses them.
	return { base, version: version.id, packages: __ACCOUNTS__ ? new URL('/api/python/', location.href).href : version.packages };
}

/** How long a program may take to end when it is told to. */
const PATIENCE = 1500;

export class Python {
	#worker!: Worker;
	#shared!: Shared;
	#output!: Messages;
	#input!: Messages;
	#speaker: Speaker | null = null;
	#waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
	#number = 0;
	/** What the worker has of the files. */
	#files: Files = new Map();
	/** What it is to have. */
	#wanted: Files = new Map();
	#directories: string[] = [];
	/** The directories as the worker has got them. */
	#made = '';
	#timer: ReturnType<typeof setInterval> | undefined;
	#running = false;
	/** Whether the program waits for the user in the debugger, and listens meanwhile. */
	#paused = false;
	#closed = false;

	private constructor(private readonly events: PythonEvents) {}

	static async start(events: PythonEvents): Promise<Python> {
		const python = new Python(events);
		await python.#start();
		return python;
	}

	#start(): Promise<unknown> {
		const shared = (this.#shared = createShared());
		this.#output = new Messages(new Ring(shared.output));
		this.#input = new Messages(new Ring(shared.input));
		this.#files = new Map();
		this.#made = '';
		this.#worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		this.#worker.onmessage = ({ data }: MessageEvent<Answer>) => this.#receive(data);
		this.#worker.onerror = (event) => this.#restart('crashed', event.message);
		return this.#ask({ type: 'start', ...place(), shared, size: { width: screen.width || 1280, height: screen.height || 720 }, language: document.documentElement.lang || 'en' });
	}

	#ask(request: Request): Promise<any> {
		const id = this.#number++;
		const answer = new Promise((resolve, reject) => this.#waiting.set(id, { resolve, reject }));
		this.#worker.postMessage({ id, request });
		return answer;
	}

	#receive(message: Answer) {
		// First what was printed before.
		this.#read();
		const { events } = this;
		switch (message.type) {
			case 'answer':
				this.#waiting.get(message.id)?.resolve(message.value);
				return void this.#waiting.delete(message.id);
			case 'failed':
				if (message.fatal) return this.#restart('crashed', message.message);
				this.#waiting.get(message.id)?.reject(new Error(message.message));
				return void this.#waiting.delete(message.id);
			case 'loading':
				return events.onLoading(message.share);
			case 'package':
				return events.onPackages(message.names);
			case 'package-failed':
				return events.onPackagesFailed(message.names);
			case 'waiting':
				return events.onWaiting(message.on);
			case 'window':
				return events.onWindow(new Picture(message.width, message.height, message.buffer));
			case 'closed':
				if (!this.#running) this.#rest();
				return events.onWindow(null);
			case 'caption':
				return events.onCaption(message.text);
			case 'cursor':
				return events.onCursor(message.name);
			case 'image':
				return events.onImage(message.data, message.title, message.slot);
			case 'paused':
				this.#paused = true;
				return events.onPaused(message.recording);
			case 'points':
				return events.onPoints(JSON.parse(message.points));
			case 'sound':
				this.#speaker ??= new Speaker();
				return this.#speaker.play(this.#shared.audio);
		}
	}

	#read = () => {
		for (const { kind, data } of this.#output.read()) this.events.onOutput(kind, data);
	};

	/** Nothing comes any more until something runs again. */
	#rest() {
		clearInterval(this.#timer);
		this.#timer = undefined;
	}

	#restart(reason: 'stopped' | 'crashed', message: string = reason): void {
		if (this.#closed) return;
		this.#read();
		this.#rest();
		this.#worker.terminate();
		this.#paused = false;
		this.#speaker?.stop();
		const waiting = [...this.#waiting.values()];
		this.#waiting.clear();
		if (reason === 'crashed') console.warn(message);
		this.events.onRestart(reason);
		this.#start().catch(console.error);
		for (const { reject } of waiting) reject(new Restarted(message));
	}

	/** The files as they are now. The worker gets what has changed before it runs something. */
	setFiles(files: Files, directories: string[] = []) {
		this.#directories = directories;
		this.#wanted = files;
	}

	async #sync() {
		const changed: Record<string, string | Uint8Array> = {};
		for (const [path, data] of this.#wanted) if (this.#files.get(path) !== data) changed[path] = data;
		const removed = [...this.#files.keys()].filter((path) => !this.#wanted.has(path));
		this.#files = new Map(this.#wanted);
		const directories = this.#directories;
		const made = directories.join('\n');
		if (removed.length || Object.keys(changed).length || made !== this.#made) await this.#ask({ type: 'files', changed, removed, directories });
		this.#made = made;
	}

	async #run(request: Request): Promise<Ended> {
		this.#timer ??= setInterval(this.#read, 30);
		this.#running = true;
		let window = false;
		try {
			await this.#sync();
			const ended: Ended = await this.#ask(request);
			window = !!ended.window;
			// What the program has written, the worker has already.
			for (const path of ended.files?.removed ?? []) this.#files.delete(path);
			for (const [path, data] of Object.entries(ended.files?.changed ?? {})) this.#files.set(path, data);
			return ended;
		} finally {
			this.#running = this.#paused = false;
			// Its buttons may still print something.
			if (!window) this.#rest();
			if (!this.#closed) this.#read();
			this.#speaker?.stop();
		}
	}

	/** everywhere: whether files in other directories are recorded, too. points: the lines at which that begins, by file. live: whether the program waits there. */
	run(path: string, { record = false, everywhere = false, points = {} as Record<string, number[]>, live = false } = {}): Promise<Ended> {
		return this.#run({ type: 'run', path, record, everywhere, points, live });
	}

	/** Runs what was typed into the console. */
	evaluate(source: string): Promise<Ended> {
		return this.#run({ type: 'evaluate', source });
	}

	complete(text: string): Promise<{ word: string; names: string[]; calls: string[] }> {
		return this.#ask({ type: 'complete', text });
	}

	step(number: number): Promise<any> {
		if (!this.#paused) return this.#ask({ type: 'step', number });
		const id = this.#number++;
		const answer = new Promise((resolve, reject) => this.#waiting.set(id, { resolve, reject }));
		this.#wish({ step: number, id });
		return answer;
	}
	/** Lets a program that waits in the debugger go on: until no more functions than these are active, or to the next point. */
	go(depth: number) {
		this.#paused = false;
		this.#wish({ go: Math.min(depth, 2 ** 31) });
	}
	setPoints(points: Record<string, number[]>, live: boolean) {
		this.#wish({ points, live });
	}
	#wish(wish: DebugWish) {
		this.#send(INPUT.debug, JSON.stringify(wish));
	}

	#send(kind: number, text = '') {
		this.#input.write(kind, new TextEncoder().encode(text));
		signal(this.#shared);
	}
	/** A line for input(), with its end. */
	input(line: string) {
		this.#send(INPUT.line, line);
	}
	endInput() {
		this.#send(INPUT.end);
	}
	send(event: WindowEvent) {
		this.#send(INPUT.event, JSON.stringify(event));
	}

	/** Ends what runs. A program that does not listen is ended together with Python. */
	async stop(): Promise<{ restarted: boolean }> {
		const running = [...this.#waiting.keys()];
		if (running.length === 0) return { restarted: false };
		this.#paused = false;
		Atomics.store(this.#shared.interrupt, 0, 2);
		signal(this.#shared);
		this.#worker.postMessage({ id: -1, request: { type: 'cancel' } satisfies Request });
		const worker = this.#worker;
		for (const end = Date.now() + PATIENCE; Date.now() < end; ) {
			await new Promise((resolve) => setTimeout(resolve, 20));
			if (worker !== this.#worker) return { restarted: true };
			if (!running.some((id) => this.#waiting.has(id))) return { restarted: false };
		}
		this.#restart('stopped');
		return { restarted: true };
	}

	close() {
		this.#closed = true;
		clearInterval(this.#timer);
		this.#speaker?.close();
		this.#worker.terminate();
		this.#waiting.clear();
	}
}
