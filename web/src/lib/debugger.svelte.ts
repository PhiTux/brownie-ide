// Goes back and forth in a run that was recorded, or is still being so.

import type { RecordedStep, RecordedValue, Recording } from './runtime/runtime';

/** How the names and values of a language are written. */
export interface Traces {
	method(type: string, method: string): string;
	type(name: string): string;
	/** A value in one line. */
	brief(value: RecordedValue, objects: RecordedStep['objects']): string;
	/** The variables of a class that all its objects share. */
	statics(name: string): string;
	/** Which code opens windows whose clicks are not recorded. */
	windows: RegExp | null;
	/** What the list of active methods is called, and two of the buttons. */
	active(): string;
	over(): string;
	out(): string;
}

/** What has recorded the run. */
export interface Recorder {
	recordedStep(step: number): Promise<RecordedStep>;
	/** Lets a program that waits run on: until no more methods than these are active, or to the next point. */
	go?(depth: number): void;
}

/** Whether the program is to wait while one looks at it. This browser remembers it. */
const LIVE = 'debug-live';
function stored(): boolean {
	try {
		return localStorage.getItem(LIVE) === '1';
	} catch {
		return false;
	}
}
let live = $state(stored());
export const debugLive = {
	get on() {
		return live;
	},
	set on(on: boolean) {
		live = on;
		try {
			if (on) localStorage.setItem(LIVE, '1');
			else localStorage.removeItem(LIVE);
		} catch {
			// Then it holds until the page is left.
		}
	}
};

export class Debugger {
	step = $state(0);
	/** What there was at the step, once the recorder has said so. */
	state = $state.raw<RecordedStep | null>(null);
	/** Which of the active methods is shown; 0 is the innermost. */
	frame = $state(0);
	/** What the user has opened or closed, by its path from the variable. */
	opened = $state.raw<Map<string, boolean>>(new Map());
	recording = $state.raw<Recording>({ steps: 0, end: null, depth: [] });
	/** Whether the program waits for the user after the last step, or is on its way to the next; null: it has ended. */
	live = $state<'paused' | 'running' | null>(null);
	#asked = 0;
	#answering: Promise<void> = Promise.resolve();

	constructor(
		readonly traces: Traces,
		readonly recorder: Recorder,
		recording: Recording,
		/** What was compiled for the run. */
		readonly sources: Map<string, string>,
		/** The entry in the output that the run begins with. */
		readonly begin: number,
		/** Whether an exception has ended it. */
		failed: boolean,
		/** Brings a file to the front. */
		private readonly open: (path: string) => void,
		/** Whether the program waits after the last step. */
		live = false
	) {
		this.recording = recording;
		if (live) this.live = 'paused';
		// Where something went wrong is what one wants to see then.
		void this.goTo(failed || live ? this.last : 0);
	}

	/** The program waits again. */
	paused(recording: Recording) {
		this.recording = recording;
		this.live = 'paused';
		void this.goTo(this.last);
	}

	/** It has ended, but what was recorded is still there. */
	ended(recording: Recording) {
		const wasThere = this.live === 'running' || this.step === this.last;
		this.recording = recording;
		this.live = null;
		void this.goTo(wasThere ? this.last : this.step);
	}

	#go(depth: number) {
		if (this.live !== 'paused') return;
		this.live = 'running';
		this.recorder.go?.(depth);
	}

	/** To the next point. */
	resume() {
		this.#go(0);
	}

	get last(): number {
		return this.recording.steps - 1;
	}

	/** Whether there are windows, whose clicks are not recorded. */
	get hasWindows(): boolean {
		const { windows } = this.traces;
		return !!windows && [...this.sources.values()].some((text) => windows.test(text));
	}

	/** Whether the state of the step is still to come. */
	busy = $state(false);

	/** The slider asks for more steps than can be answered meanwhile; only the last counts. */
	async goTo(step: number) {
		step = Math.max(0, Math.min(this.last, step));
		this.step = step;
		const number = ++this.#asked;
		this.busy = true;
		await this.#answering;
		if (number !== this.#asked) return;
		const answer = this.recorder.recordedStep(step);
		this.#answering = answer.then(
			() => {},
			() => {}
		);
		try {
			const state = await answer;
			if (number !== this.#asked) return;
			this.state = state;
			this.choose(0);
		} catch (error) {
			console.warn(error);
		} finally {
			if (number === this.#asked) this.busy = false;
		}
	}

	/** Shows another of the active methods. */
	choose(frame: number) {
		this.frame = frame;
		const path = this.pathOf(this.state?.frames[frame]?.file ?? null);
		if (path) this.open(path);
	}

	/** To the next line. Where the recording ends, a program that waits runs it. */
	next() {
		this.#after(Infinity);
	}
	/** To the next line of this method, or of the one that has called it if it ends. */
	over() {
		this.#after(this.recording.depth[this.step]);
	}
	/** Until this method has ended. */
	out() {
		this.#after(this.recording.depth[this.step] - 1);
	}
	#after(depth: number) {
		const next = this.recording.depth.findIndex((d, i) => i > this.step && d <= depth);
		if (next >= 0) void this.goTo(next);
		else if (this.live === 'paused') this.#go(depth);
		else void this.goTo(this.last);
	}

	/** The file in the project. Java knows it by its package. */
	pathOf(file: string | null): string | null {
		if (!file) return null;
		return [...this.sources.keys()].find((path) => path === file || path.endsWith('/' + file)) ?? null;
	}

	isOpen(path: string, usual: boolean): boolean {
		return this.opened.get(path) ?? usual;
	}
	toggle(path: string, open: boolean) {
		this.opened = new Map(this.opened).set(path, open);
	}
}
