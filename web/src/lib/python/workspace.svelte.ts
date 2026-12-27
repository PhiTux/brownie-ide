import { explain } from '../account/api';
import { Debugger } from '../debugger.svelte';
import { laterOutput } from '../java/recorded';
import { OutputLog, type OutputEntry, type Place } from '../output.svelte';
import { m } from '../paraglide/messages';
import { readText, sortOf, type Imported } from '../project/bluej';
import { isSafePath } from '../project/zip';
import type { Project } from '../project/project';
import type { RecordedStep, Recording } from '../runtime/runtime';
import type { RuntimeState } from '../workspace.svelte';
import { Helper, type PythonMistake } from './helper';
import { Python, Restarted, type Ended } from './runtime';
import type { Picture, Question, WindowEvent } from './shared';
import { pythonTraces } from './traces';

export interface PythonDiagnostic {
	kind: 'error';
	file: string;
	line: number;
	start: number;
	end: number;
	message: string;
	quiet?: boolean;
}

/** A picture that a program has drawn, such as a plot. */
export interface Plot {
	key: number;
	title: string;
	url: string;
	/** Of which plot it is the newest version, or -1. */
	slot: number;
}

export interface Still {
	width: number;
	height: number;
	/** Red, green and blue of each pixel. */
	pixels: Uint8Array;
}

/** What the server takes of a project, see ProjectFrame. */
const MAX_PROJECT = 40 * 1024 * 1024;
const MAX_PLOTS = 30;
/** How long nothing is typed before the code is looked at. */
const PAUSE = 900;

export const isPython = (path: string) => path.endsWith('.py');

export class PythonWorkspace {
	name = $state('');
	/** All files, in the order of their names. */
	paths = $state.raw<string[]>([]);
	active = $state<string | null>(null);
	/** Where the editor should go; a new object each time. */
	jump = $state.raw<Place | null>(null);

	runtime = $state.raw<RuntimeState>({ state: 'loading', share: 0 });
	/** A program of the project, or what was typed into the console. */
	running = $state<'program' | 'console' | null>(null);
	/** Whether it waits for a line. */
	waiting = $state(false);
	/** Packages that are being loaded. */
	packages = $state.raw<string[]>([]);
	readonly log = new OutputLog();
	readonly output = $derived(this.log.entries);

	/** The window of a program. It stays when the program has ended. */
	picture = $state.raw<Picture | null>(null);
	/** Whether the program still looks after it. */
	live = $state(false);
	caption = $state('');
	cursor = $state('default');
	plots = $state.raw<Plot[]>([]);
	/** What the program asks in a dialog. */
	question = $state.raw<Question | null>(null);

	/** Of the last run. */
	#mistake = $state.raw<PythonDiagnostic | null>(null);
	/** What Python would not understand, while one types. */
	#typing = $state.raw<PythonDiagnostic | null>(null);
	readonly diagnostics = $derived.by(() => {
		const typing = this.#typing;
		const mistake = this.#mistake;
		return [...(mistake ? [mistake] : []), ...(typing && !(mistake?.file === typing.file && mistake.line === typing.line) ? [typing] : [])];
	});

	/** The run that is looked at step by step. */
	debug = $state.raw<Debugger | null>(null);
	/** Whether what is typed into the console is looked at as well. */
	debugConsole = $state(false);
	/** Whether to go into the files of other directories. */
	debugEverywhere = $state(false);
	/** Whether a run is being recorded. */
	recording = $state(false);
	/** Changes with each change of the code. */
	#version = $state(0);
	readonly debugOutdated = $derived.by(() => {
		void this.#version;
		return !!this.debug && [...this.debug.sources].some(([path, text]) => this.project.text(path)?.toString() !== text);
	});
	readonly later = $derived(this.debug?.state ? laterOutput(this.output, this.debug.begin, this.debug.state.output, this.debug.step === this.debug.last) : new Map<number, number>());
	/** What the window showed at the step. */
	readonly still = $derived((this.debug?.state as (RecordedStep & { picture?: Still }) | null)?.picture ?? null);

	readonly ready = $derived(this.runtime.state === 'ready');
	/** What the button starts: the file that is open, or else the last program. */
	readonly program = $derived.by(() => {
		if (this.active && isPython(this.active)) return this.active;
		if (this.#last && this.paths.includes(this.#last)) return this.#last;
		return this.#first;
	});
	readonly #first = $derived.by(() => ['main.py', '__main__.py'].find((path) => this.paths.includes(path)) ?? this.paths.find((path) => isPython(path) && !path.includes('/')) ?? this.paths.find(isPython) ?? null);
	#last = $state<string | null>(null);

	#python: Python | null = null;
	readonly #helper: Helper;
	#restarts = 0;
	/** Windows and plots of an earlier run, which go as soon as there are new ones. */
	#old = false;
	#key = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;
	#ended: Promise<void> = Promise.resolve();

	constructor(
		readonly project: Project,
		private readonly options: { /** Whether the files of the project may be changed. */ mayChange: () => boolean }
	) {
		this.#helper = new Helper(() => project.sources());
		this.#refresh();
		this.active = this.#first ?? this.paths[0] ?? null;
		project.files.observeDeep(this.#onFiles);
		project.info.observe(this.#refresh);
	}

	// ---- the project ----

	#refresh = () => {
		const { project } = this;
		this.name = project.name;
		const paths = [...project.files.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
		if (paths.join('\n') !== this.paths.join('\n')) this.paths = paths;
		if (this.active && !project.files.has(this.active)) this.active = this.#first ?? paths[0] ?? null;
	};

	#onFiles = () => {
		this.#refresh();
		this.#version++;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.#look(), PAUSE);
	};

	/** Looks for mistakes in the open file after it was changed. */
	async #look() {
		const mistake = this.#mistake;
		// Its place is no longer known.
		if (mistake && this.#mistaken !== this.project.text(mistake.file)?.toString()) this.#mistake = null;
		const path = this.active;
		const text = path && isPython(path) ? this.project.text(path)?.toString() : undefined;
		if (text === undefined || !this.ready || !this.options.mayChange()) return void (this.#typing = null);
		const found = await this.#helper.check(path!, text);
		if (found === undefined || this.#closed || this.active !== path || this.project.text(path!)?.toString() !== text) return;
		this.#typing = found && diagnosticOf(path!, text, found, true);
	}
	/** The text in which the mistake of the last run is. */
	#mistaken = '';

	goTo(place: Place) {
		this.active = place.path;
		this.jump = { ...place };
	}

	/** Why a file can't have this path, or null. */
	pathProblem(path: string, except?: string): 'invalid' | 'taken' | 'sort' | null {
		if (!isSafePath(path) || path.split('/').some((part) => /[\\:*?"<>|\x00-\x1f]/.test(part) || /[. ]$/.test(part) || part.startsWith(' ')) || path.length > 200) return 'invalid';
		const lower = path.toLowerCase();
		for (const other of this.paths) {
			if (other === except) continue;
			const taken = other.toLowerCase();
			// A file can't be a directory at the same time.
			if (taken === lower || taken.startsWith(`${lower}/`) || lower.startsWith(`${taken}/`)) return 'taken';
		}
		// A picture does not become a text by its name.
		if (except && !this.project.text(except) && ['source', 'text'].includes(sortOf(path))) return 'sort';
		return sortOf(path) === 'none' ? 'invalid' : null;
	}

	create(path: string) {
		this.project.addText(path, '');
		this.active = path;
	}

	rename(path: string, target: string) {
		const active = this.active === path;
		this.project.movePath(path, target);
		if (this.#last === path) this.#last = target;
		if (active) this.active = target;
	}

	remove(path: string) {
		this.project.remove(path);
	}

	async add(imported: Imported, replace: boolean) {
		const added = this.project.merge(imported, replace);
		this.note('info', m.python_added({ count: added.length }));
		const first = added.find((path) => isPython(path) && !path.includes('/')) ?? added.find(isPython);
		if (first) this.active = first;
	}

	note(kind: 'info' | 'error', text: string) {
		this.log.print(kind, text);
	}

	// ---- Python ----

	async start() {
		try {
			const python = await Python.start({
				onLoading: (share) => {
					if (!this.#closed && this.runtime.state !== 'ready') this.runtime = share >= 1 ? { state: 'starting' } : { state: 'loading', share };
				},
				onOutput: (fd, bytes) => this.log.add(fd, bytes),
				onPackages: (names) => (this.packages = names),
				onPackagesFailed: (names) => this.log.print('error', m.python_packages_failed({ names: names.join(', ') })),
				onWaiting: (on) => (this.waiting = on),
				onWindow: (picture) => {
					this.#fresh();
					this.picture = picture;
					this.live = true;
				},
				onCaption: (text) => (this.caption = text),
				onCursor: (name) => (this.cursor = name),
				onQuestion: (question) => (this.question = question),
				onImage: this.#onImage,
				onRestart: (reason) => {
					this.#restarts++;
					this.debug = null;
					this.waiting = false;
					this.packages = [];
					this.log.print(reason === 'crashed' ? 'error' : 'info', reason === 'crashed' ? m.python_crashed() : m.python_stopped_restarted());
				}
			});
			if (this.#closed) return python.close();
			this.#python = python;
			this.runtime = { state: 'ready' };
		} catch (error) {
			console.error(error);
			if (!this.#closed) this.runtime = { state: 'failed', message: String(error) };
		}
	}

	#onImage = (data: Uint8Array, title: string, slot: number) => {
		this.#fresh();
		const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'image/png' }));
		const before = slot < 0 ? undefined : this.plots.find((plot) => plot.slot === slot);
		if (before) {
			this.plots = this.plots.map((plot) => (plot === before ? { ...plot, title, url } : plot));
			setTimeout(() => URL.revokeObjectURL(before.url), 1000);
			return;
		}
		const plots = [...this.plots, { key: ++this.#key, title, url, slot }];
		for (const { url } of plots.slice(0, -MAX_PLOTS)) URL.revokeObjectURL(url);
		this.plots = plots.slice(-MAX_PLOTS);
	};

	/** What was there before goes. */
	#fresh() {
		if (this.#old) this.closeGraphics();
	}

	/** The program is asked to end, and its window goes with it. */
	closeWindow() {
		if (!this.live) return this.closeGraphics();
		this.#closing = true;
		this.send({ type: 'quit' });
	}
	#closing = false;

	closeGraphics() {
		this.#old = false;
		this.picture = null;
		this.caption = '';
		this.cursor = 'default';
		for (const { url } of this.plots) URL.revokeObjectURL(url);
		this.plots = [];
	}

	close() {
		this.#closed = true;
		clearTimeout(this.#timer);
		this.project.files.unobserveDeep(this.#onFiles);
		this.project.info.unobserve(this.#refresh);
		this.closeGraphics();
		this.#helper.close();
		this.#python?.close();
		this.#python = null;
	}

	// ---- running ----

	async run(path = this.program, { debug = false } = {}) {
		if (!path || !this.ready) return;
		if (this.running) {
			// Who changes something and starts again wants to see the new program.
			await this.stop();
			await this.#ended;
		}
		this.#last = path;
		this.#old = true;
		await this.#guard('program', debug, this.log.print('call', path), (python) => python.run(path, { record: debug, everywhere: this.debugEverywhere }));
		// There was nothing new to show.
		if (this.#old && !this.running) this.closeGraphics();
	}

	/** Runs what was typed into the console. False: there has to be more of it. */
	async evaluate(source: string): Promise<boolean> {
		if (!this.ready || this.running) return true;
		const entry = this.log.print('call', source.replace(/\s+$/, '').split('\n').map((line, i) => (i ? '... ' : '>>> ') + line).join('\n'));
		const debug = this.debugConsole;
		const ended = await this.#guard('console', debug, entry, (python) => python.evaluate(source, { record: debug }));
		if (ended?.status !== 'incomplete') return true;
		this.log.remove(entry);
		return false;
	}

	async #guard(what: 'program' | 'console', debug: boolean, begin: number, start: (python: Python) => Promise<Ended>): Promise<Ended | null> {
		const python = this.#python;
		if (!python || this.running) return null;
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#ended = promise;
		this.running = what;
		this.recording = debug;
		this.debug = null;
		if (what === 'program') this.#mistake = null;
		const sources = this.project.sources();
		python.setFiles(new Map<string, string | Uint8Array>([...this.project.texts(), ...this.project.binaries()]));
		const restarts = this.#restarts;
		try {
			const ended = await start(python);
			if (this.#closed || ended.status === 'incomplete') return ended;
			this.log.flush();
			if (ended.files && this.options.mayChange()) this.#take(ended.files);
			if (ended.status === 'stopped') this.note('info', m.output_stopped());
			else if (what === 'program' && ended.status === 'ended') this.note('info', m.output_finished());
			const { error } = ended;
			const text = error && sources.get(error.file);
			if (error && text !== undefined && text !== null) {
				this.#mistake = diagnosticOf(error.file, text, error);
				this.#mistaken = text;
				this.#typing = null;
				if (!debug) this.active = error.file;
			}
			if (debug) this.#show(ended, sources, begin);
			return ended;
		} catch (error) {
			if (!(error instanceof Restarted)) this.note('error', explain(error));
			else if (debug && !this.#closed) this.note('info', m.python_debug_lost());
			return null;
		} finally {
			if (this.#restarts !== restarts) this.#old = false;
			this.running = null;
			this.recording = false;
			this.waiting = false;
			this.question = null;
			this.live = false;
			if (this.#closing) this.picture = null;
			this.#closing = false;
			this.packages = [];
			resolve();
		}
	}

	#show(ended: Ended, sources: Map<string, string>, begin: number) {
		const recording = JSON.parse(ended.recording ?? 'null') as Recording | null;
		if (!recording?.steps) return this.note('info', m.debug_nothing());
		const python = this.#python!;
		this.debug = new Debugger(pythonTraces, { recordedStep: (step) => python.step(step) }, recording, sources, begin, ended.status === 'error' && recording.end === 'finished', (path) => {
			if (this.project.files.has(path)) this.active = path;
		});
	}

	/** What a program has written comes into the project. Code that is there already stays as the user has written it. */
	#take({ changed, removed }: NonNullable<Ended['files']>) {
		const { project } = this;
		const wanted = Object.entries(changed).filter(([path]) => !(isPython(path) && project.files.has(path)) && this.pathProblem(path, path) !== 'invalid');
		const size = [...project.texts(), ...project.binaries()].reduce((sum, [path, content]) => sum + (changed[path] ? 0 : content.length), 0);
		if (wanted.reduce((sum, [, data]) => sum + data.length, size) > MAX_PROJECT) return this.note('error', m.python_files_large());
		project.doc.transact(() => {
			for (const [path, data] of wanted) {
				const text = readText(path, data, true);
				if (text === null) project.files.set(path, data);
				else project.setText(path, text);
			}
			for (const path of removed) if (!isPython(path)) project.remove(path);
		});
	}

	async stop() {
		if (!this.running || !this.#python) return;
		await this.#python.stop();
	}

	/** A line for the program. */
	input(line: string) {
		if (!this.running || !this.#python) return;
		this.log.print('input', `${line}\n`);
		this.waiting = false;
		this.#python.input(`${line}\n`);
	}
	endInput() {
		this.#python?.endInput();
	}
	/** null: the dialog was closed. */
	answer(text: string | null) {
		this.question = null;
		if (this.running) this.#python?.answer(text);
	}
	/** Something has happened to the window. */
	send(event: WindowEvent) {
		if (this.running) this.#python?.send(event);
	}

	// ---- help while typing ----

	/** What names in the running Python begin with. null: it is busy. */
	async names(text: string): Promise<{ word: string; names: string[]; calls: string[] } | null> {
		if (!this.#python || this.running || !this.ready) return null;
		return this.#python.complete(text).catch(() => null);
	}
	get helper(): Helper {
		return this.#helper;
	}

	closeDebugger() {
		this.debug = null;
	}

	clearOutput() {
		this.log.clear();
	}
}

/** Lines and columns begin with 1; an end of 0 is that of the line. */
function diagnosticOf(file: string, text: string, { line, column, end, message }: PythonMistake, quiet = false): PythonDiagnostic {
	const lines = text.split('\n');
	const number = Math.min(Math.max(1, line), lines.length);
	const start = lines.slice(0, number - 1).reduce((sum, line) => sum + line.length + 1, 0);
	const content = lines[number - 1];
	const indent = content.length - content.trimStart().length;
	const from = Math.min(Math.max(column - 1, indent), Math.max(0, content.length - 1));
	return { kind: 'error', file, line: number, start: start + from, end: start + (end > column ? Math.min(end - 1, content.length) : content.length), message, quiet };
}

export type { OutputEntry };
