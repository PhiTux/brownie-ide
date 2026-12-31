import { ApiError, explain } from './account/api';
import { Breakpoints } from './breakpoints.svelte';
import { Debugger, debugLive } from './debugger.svelte';
import type { Suggestion } from './java/completion';
import { memberPlace, overrides } from './java/override';
import { codeLines, lineFrom } from './java/lines';
import { javaTraces } from './java/traces';
import { laterOutput } from './java/recorded';
import { analyse, arrows, binaryName, className, codeOnly, isClassName, type SourceInfo } from './java/source';
import { formatValue, isObject, shortType, type JavaValue, writeArgument } from './java/values';
import { touch } from './touch';
import { m } from './paraglide/messages';
import { getLocale } from './paraglide/runtime';
import { OutputLog, type OutputEntry, type Place } from './output.svelte';
import { sortOf, type Imported } from './project/bluej';
import { fileName, type Project } from './project/project';
import { hashSources, loadJUnit, resultsFor, runTests, testsOf, type Test, type TestResult } from './tests';
import { goCommand, pointsCommand } from './runtime/debugging';
import { tellingWaits } from './runtime/input';
import { getRuntime, type CallHint, type ClassFiles, type ClassInfo, type Completions, type Diagnostic, type Executable, type Method, type Session, type Recording, type SessionError, type WindowInfo } from './runtime/runtime';

export interface BenchObject {
	name: string;
	type: string;
	id: number;
}

export type RuntimeState = { state: 'loading'; share: number } | { state: 'starting' } | { state: 'ready' } | { state: 'failed'; message: string };

/** A constructor or method that was picked and may need arguments. */
export type Call = { kind: 'new'; className: string; member: Executable } | { kind: 'method'; target: BenchObject | string; member: Method };

/** The tests of a task, which are not in the project. */
export interface AssignedTests {
	readonly tests: Test[];
	/** Of the last run. */
	readonly results: TestResult[];
	/** hash: of the sources that are about to be tested. */
	fetch(hash: string): Promise<{ classes: ClassFiles; tests: Test[]; finish(results: TestResult[]): Promise<void> }>;
}

export interface WorkspaceOptions {
	/** Whether the project may have test classes. */
	mayTest?: boolean;
	assigned?: AssignedTests;
	/** After each time the user has compiled, also with mistakes. */
	oncompiled?: () => void;
}

const isLibrary = (path: string) => path.toLowerCase().endsWith('.jar');

export class Workspace {
	name = $state('');
	/** What the diagram and the tabs show. */
	sources = $state.raw<Map<string, SourceInfo>>(new Map());
	textFiles = $state.raw<string[]>([]);
	/** Pictures, JARs and the like. */
	binaryFiles = $state.raw<string[]>([]);
	positions = $state.raw<Map<string, { x: number; y: number }>>(new Map());
	arrows = $derived(arrows(this.sources));
	/** The files with a tab, in the order in which they were opened. */
	tabs = $state.raw<string[]>([]);
	#active = $state<string | null>(null);
	/** The one that the editor shows. */
	get active(): string | null {
		return this.#active;
	}
	set active(path: string | null) {
		if (path && !this.tabs.includes(path)) this.tabs = [...this.tabs, path];
		this.#active = path;
	}
	/** Where the editor should go; a new object each time. */
	jump = $state.raw<Place | null>(null);

	runtime = $state.raw<RuntimeState>({ state: 'loading', share: 0 });
	/** Sources changed since they were compiled, and what depends on them. */
	stale = $state.raw<Set<string>>(new Set());
	diagnostics = $state.raw<Diagnostic[]>([]);
	compiling = $state(false);
	running = $state(false);
	/** Whether the program waits until something is typed. */
	waiting = $state(false);
	/** How many have ended; objects may have changed since. */
	calls = $state(0);
	windows = $state.raw<WindowInfo[]>([]);
	bench = $state.raw<BenchObject[]>([]);
	readonly log = new OutputLog();
	readonly output = $derived(this.log.entries);

	/** The run that is looked at step by step. */
	debug = $state.raw<Debugger | null>(null);
	/** Whether each call the user makes is looked at in the debugger, not only a run started with it. Until the next compiling. */
	debugCalls = $state(false);
	/** Where the debugger begins, or waits. */
	readonly breakpoints: Breakpoints;
	/** Whether the code is no longer the one that ran. */
	readonly debugOutdated = $derived(!!this.debug && this.stale.size > 0);
	/** What the program had not printed yet at the step: from where on in each entry of the output. */
	readonly later = $derived(this.debug?.state && this.debug.live !== 'running' ? laterOutput(this.output, this.debug.begin, this.debug.state.output, this.debug.step === this.debug.last) : new Map<number, number>());

	testing = $state(false);
	/** Of the tests in the project. */
	#own = $state.raw<{ tests: Test[]; results: TestResult[] }>({ tests: [], results: [] });
	readonly tests = $derived.by(() => this.options.assigned?.tests ?? this.#own.tests);
	readonly testResults = $derived.by(() => this.options.assigned?.results ?? this.#own.results);
	readonly hasTests = $derived.by(() => !!this.options.assigned?.tests.length || (!!this.options.mayTest && [...this.sources.values()].some((info) => info.isTest)));

	readonly hasMain = $derived([...this.sources.values()].some((info) => info.hasMain));

	readonly ready = $derived(this.runtime.state === 'ready');
	readonly canStop = $derived(this.running || this.windows.some((w) => w.visible));

	#session: Session | null = null;
	#compiled = new Map<string, string>();
	#classFiles: ClassFiles = {};
	#libraries: Record<string, Uint8Array> = {};
	#hasJUnit = false;
	#muted = false;
	/** Whether the JVM records what runs. */
	#recording = $state(false);
	/** Whether to look at calls from now on would cost the objects. */
	readonly debugLosesObjects = $derived(!this.#recording && this.bench.length > 0);
	/** Which run is to be shown in the debugger; the last one counts. */
	#watched = 0;
	/** Shows the program where it waits now. */
	#paused: (() => Promise<void>) | null = null;
	/** The lines that Java can stop at, by the path of the file as Java knows it. */
	#lines = new Map<string, number[]>();
	/** How often Java was started again. That loses a recording. */
	#restarts = 0;
	#answered: ReturnType<typeof setTimeout> | undefined;
	#classes = new Map<string, Promise<ClassInfo>>();
	#counters = new Map<string, number>();
	#asked = { complete: 0, parameters: 0 };
	#answering: Promise<void> = Promise.resolve();
	#ended: Promise<void> = Promise.resolve();
	/** The entry that says that the program has ended. */
	#finished: number | null = null;
	#closed = false;

	constructor(
		readonly project: Project,
		readonly options: WorkspaceOptions = {}
	) {
		this.breakpoints = new Breakpoints(project, () => this.#pointsChanged());
		this.#refresh();
		// Of several, the user chooses.
		if (this.sources.size === 1) this.active = [...this.sources.keys()][0];
		project.files.observeDeep(this.#refresh);
		project.diagram.observe(this.#refreshPositions);
		project.info.observe(this.#refresh);
	}

	// ---- the project ----

	#refresh = () => {
		const { project } = this;
		this.breakpoints.refresh();
		this.name = project.name;
		const infos = new Map<string, SourceInfo>();
		for (const [path, text] of project.sources()) infos.set(path, analyse(text));
		this.sources = infos;
		this.textFiles = [...project.texts().keys()].filter((path) => !path.endsWith('.java'));
		this.binaryFiles = [...project.binaries().keys()];
		for (const path of this.tabs) if (!project.files.has(path)) this.closeTab(path);
		this.#refreshPositions();
		this.#refreshStale();
	};

	/** The one next to it is shown then. */
	closeTab(path: string) {
		const at = this.tabs.indexOf(path);
		if (at < 0) return;
		this.tabs = this.tabs.filter((other) => other !== path);
		if (this.active === path) this.active = this.tabs[Math.min(at, this.tabs.length - 1)] ?? null;
	}

	/** A file gets another path, and its tab stays where it is. */
	#renamed(path: string, rename: () => string): string {
		const { tabs, active } = this;
		const target = this.breakpoints.moving(rename, (other, target) => (other === path ? target : other));
		this.tabs = tabs.map((other) => (other === path ? target : other));
		this.#active = active === path ? target : active;
		return target;
	}

	renameClass(path: string, name: string) {
		this.#renamed(path, () => this.project.renameClass(path, name));
	}

	#refreshPositions = () => {
		this.positions = new Map(this.project.diagram);
	};

	#refreshStale() {
		const texts = this.project.sources();
		const stale = new Set([...texts].filter(([path, text]) => this.#compiled.get(path) !== text).map(([path]) => path));
		for (const path of this.#compiled.keys()) if (!texts.has(path)) for (const p of texts.keys()) stale.add(p);
		const all = arrows(this.sources);
		for (let size = -1; size !== stale.size; ) {
			size = stale.size;
			for (const arrow of all) if (stale.has(arrow.to)) stale.add(arrow.from);
		}
		this.stale = stale;
	}

	/** Why a name can't be given to a class, or null. */
	nameProblem(name: string, except?: string): 'invalid' | 'taken' | null {
		if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name)) return 'invalid';
		const taken = [...this.sources.keys()].some((path) => path !== except && className(path).toLowerCase() === name.toLowerCase());
		return taken ? 'taken' : null;
	}

	goTo(place: Place) {
		this.active = place.path;
		this.jump = { ...place };
	}

	/** Adds another project to this one, also for the running JVM. */
	async add(imported: Imported, replace: boolean) {
		const added = this.project.merge(imported, replace);
		this.#print('info', m.import_added({ count: added.filter((path) => path.endsWith('.java')).length }));
		const first = added.find((path) => path.endsWith('.java'));
		if (first) this.active = first;
		const session = this.#session;
		// Without one, the JVM is yet to start and gets everything then.
		if (!session) return;
		try {
			for (const path of added) if (!path.endsWith('.java') && !isLibrary(path)) await session.writeFile(path, imported.texts.get(path) ?? imported.binaries.get(path)!);
			const libraries = added.filter(isLibrary);
			if (!libraries.length) return;
			if (this.running) await this.stop();
			for (const path of libraries) this.#libraries[path.slice(path.lastIndexOf('/') + 1)] = imported.binaries.get(path)!;
			await session.setLibraries({ ...this.#libraries, ...(this.#hasJUnit ? await loadJUnit() : {}) });
			this.#classes.clear();
		} catch (error) {
			this.#report(error as SessionError);
		}
	}

	/** Why a file that is no class can't get this name, or null. */
	fileNameProblem(path: string, name: string): 'invalid' | 'sort' | 'taken' | null {
		if (name !== fileName(name)) return 'invalid';
		if (sortOf(name) !== sortOf(path)) return 'sort';
		const target = (path.slice(0, path.lastIndexOf('/') + 1) + name).toLowerCase();
		return [...this.project.files.keys()].some((other) => other !== path && other.toLowerCase() === target) ? 'taken' : null;
	}

	/** Renames a file that is no class, also for the running JVM. */
	async renameFile(path: string, name: string) {
		const target = this.#renamed(path, () => this.project.renameOther(path, name));
		if (target === path) return;
		if (isLibrary(path)) return this.#findLibraries(); // The classes in it are the same.
		try {
			await this.#session?.deleteFile(path);
			await this.#session?.writeFile(target, this.project.text(target)?.toString() ?? this.project.binaries().get(target)!);
		} catch (error) {
			this.#report(error as SessionError);
		}
	}

	#findLibraries() {
		this.#libraries = {};
		for (const [path, data] of this.project.binaries()) if (isLibrary(path)) this.#libraries[path.slice(path.lastIndexOf('/') + 1)] = data;
	}

	/** Removes a file that is no class, also for the running JVM. */
	async removeFile(path: string) {
		this.project.remove(path);
		const session = this.#session;
		if (!session) return;
		try {
			if (!isLibrary(path)) return await session.deleteFile(path);
			if (this.running) await this.stop();
			this.#findLibraries();
			await session.setLibraries({ ...this.#libraries, ...(this.#hasJUnit ? await loadJUnit() : {}) });
			// The classes may have needed it.
			this.#classes.clear();
			this.#compiled = new Map();
			this.#refreshStale();
		} catch (error) {
			this.#report(error as SessionError);
		}
	}

	/** For what is not of the program itself. */
	note(kind: 'info' | 'error', text: string) {
		this.#print(kind, text);
	}

	// ---- the JVM ----

	async start(container: HTMLElement) {
		try {
			const runtime = await getRuntime((share) => {
				if (!this.#closed) this.runtime = share >= 1 ? { state: 'starting' } : { state: 'loading', share };
			});
			if (this.#closed) return;
			this.runtime = { state: 'starting' };
			const binaries = this.project.binaries();
			const files: Record<string, Uint8Array | string> = {};
			const libraries: Record<string, Uint8Array> = {};
			for (const [path, data] of binaries) {
				if (path.toLowerCase().endsWith('.jar')) libraries[path.slice(path.lastIndexOf('/') + 1)] = data;
				else files[path] = data;
			}
			for (const [path, text] of this.project.texts()) if (!path.endsWith('.java')) files[path] = text;
			this.#libraries = libraries;
			this.#hasJUnit = !!this.options.mayTest && this.hasTests;
			if (this.#hasJUnit) Object.assign(libraries, await loadJUnit());
			const session = await JavaSession.start({
				runtime: await tellingWaits(runtime, {
					onInput: () => {
						clearTimeout(this.#answered);
						this.waiting = this.running;
					},
					onPause: () => void this.#paused?.().catch(console.warn)
				}),
				libraries,
				files,
				jvmOptions: [`-Duser.language=${getLocale()}`],
				windows: new JavaWindows({ container, onChange: this.#onWindows }),
				onOutput: this.#onOutput,
				onRestart: ({ reason, exitCode }) => {
					this.bench = [];
					this.windows = [];
					this.debug = null;
					this.#noInput();
					this.#restarts++;
					if (reason === 'exited') this.#print('info', m.output_exited({ code: exitCode ?? 0 }));
					else if (reason === 'crashed') this.#print('error', m.output_crashed());
				}
			});
			if (this.#closed) return session.close();
			this.#session = session;
			this.runtime = { state: 'ready' };
			// So that a click on a class offers its constructors right away.
			if (this.sources.size > 0) await this.compile({ quiet: true });
			// The first question takes a second or two, so it is not left to the user.
			const [first] = this.project.sources();
			if (first) void this.completions(first[0], first[1], first[1].lastIndexOf('}'));
		} catch (error) {
			console.error(error);
			if (!this.#closed) this.runtime = { state: 'failed', message: error instanceof Error ? error.message : String(error) };
		}
	}

	#onWindows = (windows: WindowInfo[]) => {
		this.windows = windows;
		// Swing programs often open their window only after main has ended.
		if (this.#finished !== null && windows.some((w) => w.visible)) {
			this.log.remove(this.#finished);
			this.#finished = null;
		}
	};

	close() {
		this.#closed = true;
		this.project.files.unobserveDeep(this.#refresh);
		this.project.diagram.unobserve(this.#refreshPositions);
		this.project.info.unobserve(this.#refresh);
		this.#session?.close();
		this.#session = null;
	}

	/** Compiles everything. quiet: says nothing about errors in the output. */
	async compile({ quiet = false } = {}): Promise<boolean> {
		const session = this.#session;
		if (!session || this.compiling) return false;
		if (this.sources.size === 0) {
			if (!quiet) this.#print('info', m.output_no_classes());
			return false;
		}
		this.compiling = true;
		try {
			this.#renameFilesByType();
			if (this.running) {
				await this.stop();
				await this.#ended;
			}
			this.debugCalls = false;
			await this.#record(session, false);
			const texts = this.project.sources();
			const test = !this.options.mayTest && [...this.sources].find(([, info]) => info.isTest)?.[0];
			if (test) {
				const line = texts.get(test)!.split('\n').findIndex((text) => /\b(org\.junit|junit\.framework)\b/.test(text)) + 1;
				this.diagnostics = [{ kind: 'error', file: test, line, column: 1, start: 0, end: 0, code: 'tests', message: m.tests_teachers_only() }];
				if (!quiet) this.#print('error', `${test}:${line}  ${m.tests_teachers_only()}`, { place: { path: test, line } });
				return false;
			}
			if (this.hasTests && this.options.mayTest) await this.#useJUnit(session);
			const { success, diagnostics, classFiles } = await session.compile(Object.fromEntries(texts));
			// Places are in the text that was compiled, not in a later one.
			this.diagnostics = diagnostics.filter((d) => d.file && this.project.text(d.file)?.toString() === texts.get(d.file));
			if (success) {
				this.#compiled = texts;
				this.#classFiles = classFiles;
				this.#lines = codeLines(classFiles);
				this.#classes.clear();
				this.bench = [];
				this.#counters.clear();
				this.#refreshStale();
			}
			const errors = diagnostics.filter((d) => d.kind === 'error');
			if (quiet) return success;
			if (success) this.#print('success', m.output_compiled({ count: texts.size }));
			else {
				this.#print('error', m.output_compile_failed({ count: errors.length }));
				for (const d of errors.slice(0, 20)) {
					this.#print('error', `${d.file ? `${d.file}:${d.line}  ` : ''}${d.message}`, d.file ? { place: { path: d.file, line: d.line, column: d.column } } : {});
				}
				const first = errors.find((d) => d.file);
				if (first && !errors.some((d) => d.file === this.active)) this.active = first.file;
			}
			return success;
		} catch (error) {
			this.#report(error as SessionError);
			return false;
		} finally {
			this.compiling = false;
			if (!quiet && !this.#closed) this.options.oncompiled?.();
		}
	}

	/** Who renames a class in the code gets the file renamed too. */
	#renameFilesByType() {
		for (const [path, info] of this.sources) {
			if (!info.name || info.name === className(path) || !info.isPublic || this.nameProblem(info.name, path)) continue;
			const { name } = info;
			this.#renamed(path, () => this.project.renameFile(path, name));
		}
	}

	async #compiledOrNot(): Promise<boolean> {
		return this.stale.size === 0 || (await this.compile());
	}

	describe(name: string): Promise<ClassInfo> {
		if (!this.#session) return Promise.reject(new Error('not ready'));
		let info = this.#classes.get(name);
		if (!info) {
			info = this.#session.describeClass(name).then((result) => this.#inSourceOrder(result));
			this.#classes.set(name, info);
			info.catch(() => this.#classes.delete(name));
		}
		return info;
	}

	/** Java does not say in which order the methods were written. */
	#inSourceOrder(info: ClassInfo): ClassInfo {
		const source = [...this.sources].find(([path, source]) => binaryName(path, source) === info.name);
		const text = source && this.project.text(source[0]);
		if (!text) return info;
		const code = codeOnly(text.toString());
		const place = new Map<string, number>();
		for (const { name } of info.methods) place.set(name, code.search(new RegExp(`[\\p{L}\\p{N}_$>\\]]\\s+${name.replaceAll('$', '\\$')}\\s*\\(`, 'u')));
		return { ...info, methods: [...info.methods].sort((a, b) => place.get(a.name)! - place.get(b.name)!) };
	}

	/** The class of a source file, or null if it has none that is compiled. */
	async describeSource(path: string): Promise<ClassInfo | null> {
		const info = this.sources.get(path);
		if (!info || this.stale.has(path)) return null;
		return this.describe(binaryName(path, info)).catch(() => null);
	}

	/** Whether an object of this type can be where the other type is wanted. */
	async accepts(wanted: string, type: string): Promise<boolean> {
		// What can't be found out here, the JVM says.
		if (type === wanted || wanted === 'java.lang.Object' || type.endsWith('[]') || wanted.endsWith('[]')) return true;
		const info = await this.describe(type).catch(() => null);
		if (!info) return true;
		for (const above of [info.superclass, ...info.interfaces]) if (above && above !== 'java.lang.Object' && (await this.accepts(wanted, above))) return true;
		return false;
	}

	/** The methods to offer for an object, by the class that declares them. */
	async methodsOf(type: string): Promise<{ type: string; methods: Method[] }[]> {
		const groups: { type: string; methods: Method[] }[] = [];
		const seen = new Set<string>();
		for (let name: string | null = type; name; ) {
			const info: ClassInfo = await this.describe(name);
			const own = !name.startsWith('java');
			const methods = info.methods.filter((method) => {
				if (method.modifiers.includes('static') || method.modifiers.includes('private')) return false;
				if (!own && !method.modifiers.includes('public')) return false;
				if (seen.has(method.signature)) return false; // overridden
				seen.add(method.signature);
				return true;
			});
			if (methods.length) groups.push({ type: name, methods });
			name = info.superclass;
		}
		return groups;
	}

	// ---- help while typing ----

	/** Asks the JVM about a place in the code. One question at a time: of those that come meanwhile, only the last is asked. */
	async #ask<T>(kind: 'complete' | 'parameters', path: string, text: string, offset: number): Promise<T | null> {
		const number = ++this.#asked[kind];
		await this.#answering;
		const session = this.#session;
		// An older runtime does not have these.
		if (!session?.[kind] || number !== this.#asked[kind]) return null;
		const sources = Object.fromEntries(this.project.sources());
		const answer = session[kind]({ ...sources, [path]: text }, path, offset) as Promise<T | null>;
		this.#answering = answer.then(
			() => {},
			() => {}
		);
		return answer.catch((error) => {
			console.warn(error);
			return null;
		});
	}

	/** text: the code of path as the editor has it. */
	completions = (path: string, text: string, offset: number) => this.#ask<Completions>('complete', path, text, offset);
	/** Methods of superclasses and interfaces, to be written at this place in a class. */
	inherited = async (path: string, text: string, offset: number): Promise<Suggestion[]> => {
		const place = memberPlace(text, offset);
		const answer = place && (await this.completions(path, place.probe, place.offset));
		if (!answer) return [];
		const sources = new Map(this.project.sources()).set(path, text);
		return overrides(answer, text, { sources: sources.values(), describe: (name) => this.describe(name) });
	};
	callHint = (path: string, text: string, offset: number) => this.#ask<CallHint>('parameters', path, text, offset);

	inspect(target: { id: number }, offset = 0) {
		if (!this.#session) return Promise.reject(new Error('not ready'));
		return this.#session.inspect(target, { offset, limit: 100 });
	}

	// ---- running ----

	/** Everything runs as usual, unless it is to be looked at afterwards. Objects are not given up only to stop recording. */
	async #record(session: Session, on: boolean) {
		this.debug = null;
		if (on === this.#recording || (!on && this.bench.length)) return;
		await session.record(on);
		this.#recording = on;
		if (on && this.bench.length) this.#print('info', m.debug_objects_gone());
		// The classes were loaded again.
		this.bench = [];
		this.#counters.clear();
		this.log.entries = this.output.map((entry) => ({ ...entry, object: undefined }));
	}

	/** The points at lines that Java knows. One at a line without code goes to the next with some. */
	#points(texts: Map<string, string>): Map<string, number[]> {
		const points = new Map<string, number[]>();
		for (const [path, wanted] of this.breakpoints.lines) {
			const file = [...this.#lines.keys()].filter((name) => path === name || path.endsWith('/' + name)).sort((a, b) => b.length - a.length)[0];
			// In other code, they would be other lines.
			if (!file || this.project.text(path)?.toString() !== texts.get(path)) continue;
			const lines = wanted.map((line) => lineFrom(this.#lines.get(file)!, line));
			this.breakpoints.set(path, lines.map((line, i) => line ?? wanted[i]));
			const found = lines.filter((line) => line !== null);
			if (found.length) points.set(file, found);
		}
		return points;
	}

	#pointsChanged() {
		const { debug } = this;
		// The next run gets them anyway.
		if (debug?.live && !this.debugOutdated) void this.#session?.input(pointsCommand(this.#points(debug.sources), true)).catch(console.warn);
	}

	/** Tells the recorder how the next call is to be looked at. Afterwards, #watch shows it. */
	async #arm(session: Session, texts: Map<string, string>, debug: boolean): Promise<{ live: boolean; points: boolean }> {
		const points = debug ? this.#points(texts) : new Map<string, number[]>();
		const live = debug && debugLive.on;
		if (this.#recording) await session.input(pointsCommand(points, live));
		return { live, points: points.size > 0 };
	}

	/** Shows a run in the debugger: each time the program waits, and as soon as nothing more is recorded of it. */
	async #watch(session: Session, texts: Map<string, string>, begin: number, run: Promise<unknown>, { live, points }: { live: boolean; points: boolean }) {
		const restarts = this.#restarts;
		const number = ++this.#watched;
		let shown: Debugger | null = null;
		const show = (recording: Recording, failed: boolean, waits: boolean) =>
			(this.debug = shown = new Debugger(
				javaTraces,
				{ recordedStep: (step) => session.recordedStep(step), go: (depth) => void session.input(goCommand(depth)).catch(console.warn) },
				recording,
				texts,
				begin,
				failed,
				(path) => {
					if (this.sources.has(path)) this.active = path;
				},
				waits
			));
		this.#paused = async () => {
			const recording = await session.recording();
			if (this.#closed || this.#restarts !== restarts || number !== this.#watched || !this.running) return;
			this.log.flush();
			if (!shown) show(recording, false, true);
			else if (this.debug === shown) shown.paused(recording);
		};
		const ended = run.then(
			() => 'ended',
			(error: SessionError) => (error.code === 'exception' ? 'failed' : 'ended')
		);
		for (;;) {
			const state = await (live ? ended : Promise.race([ended, new Promise<string>((resolve) => setTimeout(resolve, 500, 'running'))]));
			const recording = await session.recording().catch(() => null);
			if (this.#closed) return;
			if (this.#restarts !== restarts) return void this.#print('info', m.debug_lost());
			// Something else has begun meanwhile.
			if (!recording || !this.#recording || number !== this.#watched) return;
			// What goes on after a limit may never end.
			if (state === 'running' && recording.end === null) continue;
			if (recording.steps === 0) return void this.#print('info', points ? m.debug_not_reached() : m.debug_nothing());
			this.log.flush();
			// The user may have closed it.
			if (shown) return void (this.debug === shown && (shown as Debugger).ended(recording));
			return void show(recording, state === 'failed' && recording.end === 'finished', false);
		}
	}

	closeDebugger() {
		const live = this.debug?.live;
		this.debug = null;
		// Nobody would let the program go on.
		if (live) void this.#session?.input(pointsCommand(new Map(), false)).then(() => this.#session?.input(goCommand(0))).catch(console.warn);
	}

	/** From now on, the debugger shows each call, or no longer. */
	async setDebugCalls(on: boolean) {
		if (!on) return void (this.debugCalls = false);
		// Compiling later would switch it off again.
		if (!this.ready || this.running || !(await this.#compiledOrNot())) return;
		// Now and not at the first call, whose object would be gone by then.
		await this.#guard(async () => {
			this.debugCalls = true;
			this.#print('info', m.debug_calls_hint());
		}, true);
	}

	/** Runs main of the class, or of the only class that has one. debug: to go through it step by step afterwards. */
	async run(path?: string, { debug = false } = {}) {
		if (!this.ready || this.running || !(await this.#compiledOrNot())) return;
		debug ||= this.debugCalls;
		const candidates: { path: string; info: ClassInfo; main: Method }[] = [];
		for (const p of path ? [path] : this.sources.keys()) {
			const info = await this.describeSource(p);
			const main = info?.methods.find(isMain);
			if (info && main) candidates.push({ path: p, info, main });
		}
		const chosen = candidates.find((c) => c.path === this.active) ?? candidates[0];
		if (!chosen) return void this.#print('info', touch ? m.output_no_main_touch() : m.output_no_main());
		const { info, main } = chosen;
		const texts = this.#compiled;
		await this.#guard(async (session) => {
			const begin = this.#print('call', `${shortType(info.name)}.main()`);
			this.#finished = null;
			const target = main.modifiers.includes('static') ? info.name : ((await session.construct(info.name, [], { signature: `${info.name}()` })) as { id: number });
			const how = await this.#arm(session, texts, debug);
			const run = session.invoke(target, main.signature, main.parameters.length ? [[]] : []);
			if (debug) void this.#watch(session, texts, begin, run, how).catch(console.warn);
			await run;
			if (!this.windows.some((w) => w.visible)) this.#finished = this.#print('info', m.output_finished());
		}, debug);
	}

	/** args: as the user wrote them, for the output, which shows valid Java; values: for Java; name: for a new object. */
	async call(call: Call, args: string[], values: unknown[], name = '') {
		const debug = this.debugCalls;
		const texts = this.#compiled;
		const written = args.map((arg, i) => writeArgument(arg, call.member.parameters[i].type, values[i])).join(', ');
		if (call.kind === 'new') {
			const type = shortType(call.className);
			name ||= this.freeName(type);
			const begin = this.#print('call', `${type} ${name} = new ${type}(${written});`);
			await this.#guard(async (session) => {
				const how = await this.#arm(session, texts, debug);
				const run = session.construct(call.className, values, { signature: call.member.signature });
				if (debug) void this.#watch(session, texts, begin, run, how).catch(console.warn);
				this.addToBench((await run) as { type: string; id: number }, name);
			}, debug);
		} else {
			const { target, member } = call;
			const on = typeof target === 'string' ? shortType(target) : target.name;
			const begin = this.#print('call', `${on}.${member.name}(${written});`);
			await this.#guard(async (session) => {
				const how = await this.#arm(session, texts, debug);
				const run = session.invoke(typeof target === 'string' ? target : { id: target.id }, member.signature, values);
				if (debug) void this.#watch(session, texts, begin, run, how).catch(console.warn);
				const value = await run;
				if (value.type !== 'void') this.#printValue(value);
			}, debug);
		}
	}

	#printValue(value: JavaValue) {
		const text = isObject(value) ? formatValue(value) : `${formatValue(value)}  (${shortType(value.type)})`;
		this.#print('value', text, isObject(value) ? { object: { type: value.type, id: value.id! } } : {});
	}

	async #guard(run: (session: Session) => Promise<void>, debug = false) {
		const session = this.#session;
		if (!session) return;
		if (this.running) return void this.#print('info', m.output_busy());
		this.running = true;
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#ended = promise;
		try {
			await this.#record(session, debug);
			// Nothing waits yet, not even an object that is made only to call its main.
			await this.#arm(session, new Map(), false);
			await run(session);
		} catch (error) {
			this.#report(error as SessionError);
		} finally {
			this.running = false;
			this.#paused = null;
			this.#noInput();
			this.calls++;
			resolve();
			this.log.flush();
		}
	}

	// ---- tests ----

	/** Only now, since most projects have no tests. */
	async #useJUnit(session: Session) {
		if (this.#hasJUnit) return;
		await session.setLibraries({ ...this.#libraries, ...(await loadJUnit()) });
		this.#hasJUnit = true;
	}

	/** Runs the tests of the task, or those in the project. */
	async test() {
		if (!this.ready || this.running || this.testing || !(await this.#compiledOrNot())) return;
		const { assigned } = this.options;
		this.testing = true;
		// They are lost anyway, and without them nothing is recorded, which would take longer.
		this.bench = [];
		try {
			await this.#guard(async (session) => {
				await this.#useJUnit(session);
				if (assigned) await this.#runAssigned(session, assigned);
				else {
					const classes = [...this.sources].filter(([, info]) => info.isTest).map(([path, info]) => binaryName(path, info));
					this.#own = this.#sorted(testsOf(await runTests(session, classes)));
				}
				// Without what the tests have left behind.
				await session.reset();
			});
		} finally {
			this.testing = false;
			this.bench = [];
			this.#classes.clear();
		}
	}

	async #runAssigned(session: Session, assigned: AssignedTests) {
		this.#muted = true;
		try {
			const { classes, tests, finish } = await assigned.fetch(await hashSources(this.project.sources()));
			await session.loadClasses({ ...this.#classFiles, ...classes });
			const reports = await runTests(session, tests.map((test) => test.class));
			await finish(resultsFor(tests, reports));
		} finally {
			await session.loadClasses(this.#classFiles).catch(console.warn);
			this.#muted = false;
		}
	}

	/** In the order in which the tests were written. */
	#sorted({ tests, results }: { tests: Test[]; results: TestResult[] }) {
		const code = [...this.project.sources().values()].join('\n');
		const place = (test: Test) => {
			const method = /\[(?:method|test-template|test-factory|test):([\p{L}\p{N}_$]+)/u.exec(test.id)?.[1];
			return method ? code.search(new RegExp(`\\b${method.replaceAll('$', '\\$')}\\s*\\(`)) : 0;
		};
		return { tests: [...tests].sort((a, b) => place(a) - place(b)), results };
	}

	/** Gives a short call the time to end. */
	async settle() {
		if (this.running) await Promise.race([this.#ended, new Promise((resolve) => setTimeout(resolve, 400))]);
	}

	async stop() {
		if (!this.#session) return;
		const { restarted } = await this.#session.stop();
		this.#print('info', restarted ? m.output_stopped_restarted() : m.output_stopped());
	}

	async input(line: string) {
		if (!this.#session) return;
		this.#print('input', line + '\n');
		// Often the program asks for more right away, and the field would flicker.
		clearTimeout(this.#answered);
		this.#answered = setTimeout(() => this.#noInput(), 250);
		await this.#session.input(line + '\n');
	}

	#noInput() {
		clearTimeout(this.#answered);
		this.waiting = false;
	}

	async endInput() {
		await this.#session?.endInput();
	}

	// ---- the object bench ----

	/** Why an object can't have a name, or null. */
	objectNameProblem(name: string): 'invalid' | 'taken' | null {
		if (!isClassName(name)) return 'invalid';
		return this.bench.some((object) => object.name === name) ? 'taken' : null;
	}

	freeName(type: string): string {
		const simple = type.replace(/<.*/, '').replaceAll('[]', 'Array').split('.').at(-1)!;
		const base = simple[0].toLowerCase() + simple.slice(1);
		let number = (this.#counters.get(base) ?? 0) + 1;
		while (this.bench.some((object) => object.name === base + number)) number++;
		return base + number;
	}

	addToBench(object: { type: string; id: number }, name = this.freeName(shortType(object.type))) {
		// Names the user has chosen don't count.
		if (name === this.freeName(shortType(object.type))) {
			const base = name.replace(/\d+$/, '');
			this.#counters.set(base, Number(name.slice(base.length)) || 0);
		}
		this.bench = [...this.bench, { name, type: object.type, id: object.id }];
	}

	removeFromBench(object: BenchObject) {
		this.bench = this.bench.filter((other) => other !== object);
		if (!this.bench.some((other) => other.id === object.id) && !this.output.some((entry) => entry.object?.id === object.id)) {
			this.#session?.release({ id: object.id }).catch(() => {});
		}
	}

	// ---- the output ----

	clearOutput() {
		this.log.clear();
	}

	#onOutput = (fd: number, bytes: Uint8Array) => {
		if (!this.#muted) this.log.add(fd, bytes);
	};

	#print(kind: OutputEntry['kind'], text: string, more: Pick<OutputEntry, 'object' | 'place'> = {}): number {
		return this.log.print(kind, text, more);
	}

	#report(error: SessionError) {
		this.log.flush();
		if (error instanceof ApiError) return void this.#print('error', error.code === 'changed' ? m.test_changed() : explain(error));
		if (error.code === 'exception' && error.exception) {
			const { type, message, frames } = error.exception;
			const place = (frame: (typeof frames)[number]) => {
				const path = [...this.sources.keys()].find((p) => frame.file && (p === frame.file || p.endsWith('/' + frame.file)) && this.#owns(p, frame.class));
				return path ? { path, line: frame.line } : undefined;
			};
			this.#print('error', `${shortType(type)}${message ? ': ' + message : ''}`);
			for (const frame of frames.slice(0, 12)) {
				const at = place(frame);
				if (at) this.#print('error', `    ${m.output_at({ place: `${shortType(frame.class)}.${frame.method}`, file: frame.file ?? '', line: frame.line })}`, { place: at });
			}
		} else if (error.code === 'busy') this.#print('info', m.output_busy());
		// Reported by stop() and onRestart.
		else if (!['stopped', 'exited', 'crashed', 'closed'].includes(error.code)) this.#print('error', error.message);
	}

	#owns(path: string, frameClass: string): boolean {
		const name = binaryName(path, this.sources.get(path)!);
		const packageOf = (s: string) => s.slice(0, s.lastIndexOf('.') + 1);
		return packageOf(name) === packageOf(frameClass);
	}
}

export function isMain(method: Method): boolean {
	if (method.name !== 'main' || method.returnType !== 'void' || method.modifiers.includes('private')) return false;
	const { parameters } = method;
	return parameters.length === 0 || (parameters.length === 1 && parameters[0].type === 'java.lang.String[]');
}

