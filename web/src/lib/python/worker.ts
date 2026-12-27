// Python runs here, in Pyodide. While a program runs, nothing else does: it
// waits like any other program, and what it needs of the page comes through
// shared memory (shared.ts).

import { TkCanvas } from './canvas';
import type { PyodideAPI } from './pyodide';
import { createScreen } from './screen';
import { INPUT, Messages, Picture, Ring, type Question, type Shared, type WindowEvent } from './shared';
import { guardStack } from './stack';
import { loadPackages, loadTurtle, startPyodide } from './start';

const modules = import.meta.glob<string>('./py/brownie_*.py', { query: '?raw', import: 'default', eager: true });

export type Request =
	| { type: 'start'; base: string; version: string; packages: string; shared: Shared; size: { width: number; height: number } }
	| { type: 'files'; changed: Record<string, Uint8Array | string>; removed: string[] }
	| { type: 'run'; path: string; record: boolean; everywhere: boolean }
	| { type: 'evaluate'; source: string; record: boolean }
	| { type: 'complete'; text: string }
	| { type: 'step'; number: number }
	/** To what waits for the browser; the rest is stopped by Shared.interrupt. */
	| { type: 'cancel' };

export interface Mistake {
	file: string;
	line: number;
	column: number;
	/** 0: to the end of the line. */
	end: number;
	message: string;
}

export interface Ended {
	status: 'ended' | 'error' | 'stopped' | 'incomplete';
	error: Mistake | null;
	/** Files that the program has written or removed. */
	files?: { changed: Record<string, Uint8Array>; removed: string[] };
	/** The recording as brownie_recorder.py describes it. */
	recording?: string | null;
}

export type Answer =
	| { type: 'answer'; id: number; value: unknown }
	| { type: 'failed'; id: number; message: string; fatal: boolean }
	| { type: 'loading'; share: number }
	/** A package that is being loaded; an empty text: no longer. */
	| { type: 'package'; names: string[] }
	| { type: 'package-failed'; names: string[] }
	| { type: 'waiting'; on: boolean }
	| { type: 'window'; width: number; height: number; buffer: SharedArrayBuffer }
	| { type: 'caption'; text: string }
	| { type: 'cursor'; name: string }
	/** null: no longer. */
	| { type: 'ask'; question: Question | null }
	| { type: 'image'; data: Uint8Array; title: string; slot: number }
	| { type: 'sound' };

const post = (answer: Answer, transfer: Transferable[] = []) => (postMessage as (message: Answer, transfer: Transferable[]) => void)(answer, transfer);

let python: PyodideAPI;
let runner: Record<string, any>;
let shared: Shared;
let output: Messages;
let input: Messages;
let audio: Ring;
let picture: Picture | null = null;
const lines: string[] = [];
let ended = false;
let quit = false;
let sounding = false;
/** The window of brownie_tk.py, while there is one. SDL's gets nothing then. */
let tk: { events: WindowEvent[] } | null = null;
let answers: string[] = [];
const canvas = new TkCanvas();

function show(width: number, height: number): Picture {
	if (picture?.width !== width || picture.height !== height) {
		picture = new Picture(width, height);
		post({ type: 'window', width, height, buffer: picture.buffer });
	}
	return picture;
}

const screen = createScreen({
	picture: (width, height, pixels) => show(width, height).put(pixels),
	cursor: (name) => post({ type: 'cursor', name }),
	queued: () => audio.used / 8,
	sound: (samples) => audio.write(new Uint8Array(samples.buffer)),
	size: { width: 1280, height: 720 }
});

/** Places that the mouse has only passed are of no use when a program is slow. */
function keep(events: WindowEvent[], event: WindowEvent) {
	const last = events.at(-1);
	if (event.type === 'mousemove' && last?.type === 'mousemove' && last.buttons === event.buttons) events.pop();
	events.push(event);
}

function pump() {
	for (const { kind, data } of input.read()) {
		if (kind === INPUT.line) lines.push(new TextDecoder().decode(data));
		else if (kind === INPUT.end) ended = true;
		else if (kind === INPUT.answer) answers.push(new TextDecoder().decode(data));
		else {
			const event = JSON.parse(new TextDecoder().decode(data)) as WindowEvent;
			if (event.type === 'quit') quit = true;
			else if (tk) keep(tk.events, event);
			else screen.send(event);
		}
	}
	if (screen.sounding !== sounding) {
		sounding = screen.sounding;
		if (sounding) post({ type: 'sound' });
	}
	screen.pump();
}

/** What the files in py/ ask for as the module brownie_host. */
const host = {
	/** Whether there was space for it. */
	write(fd: number, bytes: { toJs(): Uint8Array }): boolean {
		return output.write(fd, bytes.toJs());
	},
	/** Lets time pass until something happens. True if the program is to end. */
	wait(milliseconds: number): boolean {
		const before = Atomics.load(shared.signal, 0);
		if (screen.sounding) {
			screen.pump();
			milliseconds = Math.min(milliseconds, 15);
		}
		if (Atomics.load(shared.interrupt, 0) !== 2 && milliseconds > 0) Atomics.wait(shared.signal, 0, before, milliseconds);
		return Atomics.compareExchange(shared.interrupt, 0, 2, 0) === 2;
	},
	pump,
	/** undefined: there is none yet. */
	line: () => lines.shift() ?? (ended ? '' : undefined),
	waiting: (on: boolean) => post({ type: 'waiting', on }),
	quitting() {
		const now = quit;
		quit = false;
		return now;
	},
	width: 1280,
	height: 720,
	/** How many bytes nested calls may take. Measured: from 160 KB on, Chromium's stack is full, and Firefox's from 340 KB. */
	stack: navigator.userAgent.includes('Firefox/') ? 280_000 : 130_000,
	opened: (width: number, height: number) => void show(width, height),
	caption: (text: string) => post({ type: 'caption', text }),
	// ---- for brownie_tk.py ----
	canvas(on: boolean) {
		tk = on ? { events: [] } : null;
	},
	events(): string {
		if (!tk?.events.length) return '[]';
		return JSON.stringify(tk.events.splice(0));
	},
	draw(changes: string) {
		const image = canvas.draw(JSON.parse(changes));
		if (image) show(image.width, image.height).put(new Uint8Array(image.data.buffer));
	},
	pixels: () => canvas.pixels(),
	measure: (font: string, text: string, wrap: number) => canvas.measure(JSON.parse(font), text, wrap),
	picture(number: number, width: number, height: number, data: { toJs(): Uint8Array }) {
		canvas.picture(number, width, height, data.toJs());
	},
	ask(question: string) {
		answers = [];
		post({ type: 'ask', question: JSON.parse(question) });
	},
	answer: () => answers.shift(),
	image(data: { toJs(): Uint8Array }, title: string, slot = -1) {
		const bytes = data.toJs();
		post({ type: 'image', data: bytes, title, slot }, [bytes.buffer]);
	}
};

const PROJECT = '/project/';

function writeFiles(changed: Record<string, Uint8Array | string>, removed: string[]) {
	const { FS } = python;
	for (const path of removed) if (FS.analyzePath(PROJECT + path).exists) FS.unlink(PROJECT + path);
	for (const [path, data] of Object.entries(changed)) {
		const directory = path.slice(0, path.lastIndexOf('/') + 1);
		if (directory) FS.mkdirTree(PROJECT + directory);
		FS.writeFile(PROJECT + path, data);
	}
}

async function need(names: string[]) {
	if (names.includes('turtle')) await loadTurtle(python);
	if (names.length === 0) return;
	const missing = await loadPackages(python, names, (loading) => post({ type: 'package', names: loading }));
	post({ type: 'package', names: [] });
	if (missing.length) post({ type: 'package-failed', names: missing });
}

/** Packages from PyPI that the project asks for in requirements.txt. */
let required = '';
async function install() {
	const { FS } = python;
	const text = FS.analyzePath(PROJECT + 'requirements.txt').exists ? (FS.readFile(PROJECT + 'requirements.txt', { encoding: 'utf8' }) as string) : '';
	if (text === required) return;
	const names = text
		.split('\n')
		.map((line) => line.replace(/(^|\s)#.*/, '').trim())
		.filter((line) => line && !line.startsWith('-'));
	await need(['micropip']);
	const failed: string[] = [];
	for (const name of names) {
		post({ type: 'package', names: [name] });
		const problem = await runner.fetch(name);
		if (problem) {
			console.warn(problem);
			failed.push(name);
		}
	}
	post({ type: 'package', names: [] });
	if (failed.length) post({ type: 'package-failed', names: failed });
	else required = text;
}

async function finish(result: string | (Promise<string> & { destroy?(): void })): Promise<Ended> {
	const answer = JSON.parse(typeof result === 'string' ? result : await result) as Ended;
	if (answer.status === 'incomplete') return answer;
	const [changed, removed] = JSON.parse(runner.changed_files()) as [string[], string[]];
	answer.files = { changed: Object.fromEntries(changed.map((path) => [path, python.FS.readFile(PROJECT + path) as Uint8Array])), removed };
	answer.recording = runner.recording() as string;
	return answer;
}

function begin() {
	Atomics.store(shared.interrupt, 0, 0);
	input.ring.clear();
	audio.clear();
	lines.length = 0;
	ended = quit = sounding = false;
	picture = null;
	runner.again();
}

async function handle(request: Request): Promise<unknown> {
	switch (request.type) {
		case 'start': {
			shared = request.shared;
			output = new Messages(new Ring(shared.output));
			input = new Messages(new Ring(shared.input));
			audio = new Ring(shared.audio);
			Object.assign(host, request.size);
			python = await startPyodide(request, (share) => post({ type: 'loading', share }));
			python.canvas.setCanvas2D(screen.canvas);
			for (const [path, text] of Object.entries(modules)) python.FS.writeFile(`/lib/python3.14/site-packages/${path.slice(5)}`, text);
			python.registerJsModule('brownie_host', host);
			runner = python.pyimport('brownie_run');
			guardStack(python, JSON.parse(runner.begin()));
			python.setInterruptBuffer(shared.interrupt);
			return;
		}
		case 'files':
			return writeFiles(request.changed, request.removed);
		case 'run': {
			begin();
			await install();
			await need(JSON.parse(runner.imports([PROJECT + request.path])));
			// While packages were loading, it could be stopped, too.
			if (Atomics.compareExchange(shared.interrupt, 0, 2, 0) === 2) return { status: 'stopped', error: null } satisfies Ended;
			return finish(runner.run(request.path, request.record, request.everywhere));
		}
		case 'evaluate':
			begin();
			await need(JSON.parse(runner.imports_of(request.source)));
			return finish(runner.evaluate(request.source, request.record));
		case 'complete':
			return JSON.parse(runner.complete(request.text));
		case 'step': {
			const recorder = runner.recorder;
			if (!recorder) return null;
			const state = JSON.parse(recorder.state(request.number));
			const at = recorder.picture_at(request.number)?.toJs();
			if (at) {
				const [number, width, height] = at as number[];
				state.picture = { width, height, pixels: recorder.pixels(number).toJs() };
			}
			return state;
		}
	}
}

let busy: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<{ id: number; request: Request }>) => {
	const { id, request } = data;
	if (request.type === 'cancel') return void runner?.cancel();
	busy = busy
		.then(() => handle(request))
		.then(
			(value) => post({ type: 'answer', id, value }),
			(error) => {
				console.error(error);
				post({ type: 'failed', id, message: String(error), fatal: !(error as { type?: string }).type });
			}
		);
};
