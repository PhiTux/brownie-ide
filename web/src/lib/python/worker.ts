// Python runs here, in Pyodide. While a program runs, nothing else does: it
// waits like any other program, and what it needs of the page comes through
// shared memory (shared.ts).

import { Fonts } from './fonts';
import type { PyodideAPI } from './pyodide';
import { createScreen } from './screen';
import { INPUT, Messages, Picture, Ring, type DebugWish, type Shared, type WindowEvent } from './shared';
import { guardStack } from './stack';
import { loadPackages, loadTkinter, startPyodide } from './start';

const modules = import.meta.glob<string>('./py/brownie_*.py', { query: '?raw', import: 'default', eager: true });

export type Request =
	| { type: 'start'; base: string; version: string; packages: string; shared: Shared; size: { width: number; height: number }; language: string }
	| { type: 'files'; changed: Record<string, Uint8Array | string>; removed: string[]; /** All, also those that are empty. */ directories: string[] }
	| { type: 'run'; path: string; record: boolean; everywhere: boolean; points: Record<string, number[]>; live: boolean }
	| { type: 'evaluate'; source: string }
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
	/** In Python's words, which mistakes.ts explains. */
	message: string;
	/** Raised by the program itself. */
	own?: boolean;
}

export interface Ended {
	status: 'ended' | 'error' | 'stopped' | 'incomplete';
	error: Mistake | null;
	/** Whether a window goes on, although nothing runs any more. */
	window?: boolean;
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
	| { type: 'closed' }
	| { type: 'caption'; text: string }
	| { type: 'cursor'; name: string }
	| { type: 'image'; data: Uint8Array; title: string; slot: number }
	| { type: 'sound' }
	/** The program waits for the user in the debugger. */
	| { type: 'paused'; recording: string }
	/** Where the points of the debugger really are. */
	| { type: 'points'; points: string };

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
/** The windows of tkinter, while there are some. SDL's gets nothing then. */
let tk: { events: WindowEvent[] } | null = null;
const fonts = new Fonts();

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

/** What the page has wanted of the debugger. Steps are answered at once. */
let wishes: DebugWish[] = [];

function receive() {
	for (const { kind, data } of input.read()) {
		if (kind === INPUT.line) lines.push(new TextDecoder().decode(data));
		else if (kind === INPUT.end) ended = true;
		else if (kind === INPUT.debug) {
			const wish = JSON.parse(new TextDecoder().decode(data)) as DebugWish;
			if ('step' in wish) post({ type: 'answer', id: wish.id, value: recorded(wish.step) });
			else wishes.push(wish);
		}
		else {
			const event = JSON.parse(new TextDecoder().decode(data)) as WindowEvent;
			if (event.type === 'quit') quit = true;
			else if (tk) keep(tk.events, event);
			else screen.send(event);
		}
	}
}

function pump() {
	receive();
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
	paused: (recording: string) => post({ type: 'paused', recording }),
	points: (points: string) => post({ type: 'points', points }),
	/** As JSON. */
	wishes(): string {
		receive();
		return JSON.stringify(wishes.splice(0));
	},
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
	// ---- for brownie_tkinter.py ----
	/** RGBA at this address. */
	show: (address: number, width: number, height: number) => show(width, height).put(python._module.HEAPU8.subarray(address, address + 4 * width * height)),
	cursor: (name: string) => post({ type: 'cursor', name }),
	advance: (font: string, code: number) => fonts.advance(font, code),
	metrics: (font: string) => fonts.metrics(font),
	text: (font: string, text: string, angle: number) => fonts.draw(font, text, angle) ?? undefined,
	/** Whether the window of Tk gets what the user does, instead of SDL's. */
	canvas(on: boolean) {
		tk = on ? { events: [] } : null;
	},
	closed() {
		tk = picture = null;
		post({ type: 'closed' });
	},
	events(): string {
		if (!tk?.events.length) return '[]';
		return JSON.stringify(tk.events.splice(0));
	},
	image(data: { toJs(): Uint8Array }, title: string, slot = -1) {
		const bytes = data.toJs();
		post({ type: 'image', data: bytes, title, slot }, [bytes.buffer]);
	}
};

const PROJECT = '/project/';

/** The directories of the project that the page knows of. */
let known: string[] = [];
function writeFiles(changed: Record<string, Uint8Array | string>, removed: string[], directories: string[]) {
	const { FS } = python;
	for (const path of removed) if (FS.analyzePath(PROJECT + path).exists) FS.unlink(PROJECT + path);
	// Those within others first.
	for (const path of known.filter((path) => !directories.includes(path)).sort().reverse()) {
		try {
			FS.rmdir(PROJECT + path);
		} catch {
			// A program has put something into it, or has removed it.
		}
	}
	known = directories;
	for (const path of directories) FS.mkdirTree(PROJECT + path);
	for (const [path, data] of Object.entries(changed)) {
		const directory = path.slice(0, path.lastIndexOf('/') + 1);
		if (directory) FS.mkdirTree(PROJECT + directory);
		FS.writeFile(PROJECT + path, data);
	}
}

async function need(names: string[]) {
	if (names.includes('tkinter')) await loadTkinter(python);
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

/** What there was at a step. */
function recorded(step: number) {
	const recorder = runner.recorder;
	if (!recorder) return null;
	const state = JSON.parse(recorder.state(step));
	const at = recorder.picture_at(step)?.toJs();
	if (at) {
		const [number, width, height] = at as number[];
		state.picture = { width, height, pixels: recorder.pixels(number).toJs() };
	}
	return state;
}

async function finish(result: string | (Promise<string> & { destroy?(): void })): Promise<Ended> {
	const answer = JSON.parse(typeof result === 'string' ? result : await result) as Ended;
	// The page may still wait for a step.
	receive();
	if (answer.status === 'incomplete') return { ...answer, window: alive };
	alive = !!answer.window;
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
	wishes = [];
	ended = quit = sounding = false;
	picture = null;
	runner.again();
}

/** Whether there is a window that has to be looked after while nothing runs. */
let alive = false;
let timer: ReturnType<typeof setTimeout> | undefined;
function between() {
	try {
		alive = runner.between() as boolean;
	} catch (error) {
		console.error(error);
		alive = false;
	}
	if (alive) timer = setTimeout(between, 20);
}
async function running(run: () => Promise<Ended>): Promise<Ended> {
	clearTimeout(timer);
	try {
		return await run();
	} finally {
		if (alive) timer = setTimeout(between, 20);
	}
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
			guardStack(python, JSON.parse(runner.begin(request.language)));
			python.setInterruptBuffer(shared.interrupt);
			return;
		}
		case 'files':
			return writeFiles(request.changed, request.removed, request.directories);
		case 'run':
			return running(async () => {
				alive = false;
				begin();
				await install();
				await need(JSON.parse(runner.imports([PROJECT + request.path])));
				// While packages were loading, it could be stopped, too.
				if (Atomics.compareExchange(shared.interrupt, 0, 2, 0) === 2) return { status: 'stopped', error: null } satisfies Ended;
				return finish(runner.run(request.path, request.record, request.everywhere, JSON.stringify(request.points), request.live));
			});
		case 'evaluate':
			return running(async () => {
				begin();
				await need(JSON.parse(runner.imports_of(request.source)));
				return finish(runner.evaluate(request.source));
			});
		case 'complete':
			return JSON.parse(runner.complete(request.text));
		case 'step':
			return recorded(request.number);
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
