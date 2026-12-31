// Courses and tasks, as teachers see them.

import type { Language } from '../project/language';
import { goto } from '$app/navigation';
import { analyse, binaryName } from '../java/source';
import { readFiles, type Imported } from '../project/bluej';
import { getRuntime, type ClassFiles, type Diagnostic, type Session } from '../runtime/runtime';
import { hashSources, loadJUnit, resultsFor, runTests, testsOf, type Test, type TestResult } from '../tests';
import { api, fromBase64, toBase64 } from './api';
import type { Result } from './task.svelte';

export interface Course {
	id: string;
	name: string;
	year: string;
	archived: boolean;
	mine: boolean;
	members: number;
	teachers: string[];
}

export interface CourseDetails extends Omit<Course, 'members' | 'teachers'> {
	/** To join, for a while. */
	code: string | null;
	codeUntil: number | null;
	teachers: { id: string; name: string; substitute: boolean }[];
	members: { id: string; name: string; login: string; seen: number }[];
}

/** A PDF that belongs to the text of a task. */
export interface TaskFile {
	id: string;
	name: string;
	size: number;
}

export interface TaskCourse {
	id: string;
	name: string;
	year: string;
	due: number | null;
	showSolution: boolean;
	/** In the folders of the course. */
	folder: string | null;
	/** Whether the course sees it. */
	published: boolean;
}

/** A task as it is listed in a course. */
export interface CourseTask {
	task: string;
	title: string;
	text: string;
	files: TaskFile[];
	/** A software project: students may invite each other. */
	team: boolean;
	folder: string | null;
	due: number | null;
	language: Language;
	/** The copy of the student, or the project of the teacher. */
	project: string | null;
	showSolution: boolean;
	/** When the user has last opened it, 0: never. */
	opened: number;
	/** Of the project of the teacher or the copy of the student, else when it was published. */
	changed: number;
	created: number;
	/** For students. */
	tests: number;
	passed: number | null;
	/** Copies of others that the student works on, in a software project. */
	shared: { project: string; owner: string }[];
	/** For teachers. */
	solution: string | null;
	/** Whether there is a private project of it. */
	origin: boolean;
	/** Whether the course sees it. */
	published: boolean;
	started: number;
	/** Whether the teacher has a copy, too, to work along with the class. */
	begun: boolean;
}

/** What a student has begun among the tasks of a course. Nobody else sees it there. */
export interface OwnProject {
	project: string;
	title: string;
	folder: string | null;
	language: Language;
	opened: number;
	changed: number;
	created: number;
	/** Whether somebody is invited, who sees it as well. */
	shared: boolean;
}

export interface TaskDetails {
	id: string;
	title: string;
	text: string;
	files: TaskFile[];
	team: boolean;
	/** The projects. */
	project: string;
	solution: string | null;
	/** Whether there is a private project of a task of a course. */
	origin: boolean;
	/** What differs from what is published. */
	changes: ('template' | 'solution' | 'tests')[];
	/** The one it belongs to. */
	course: TaskCourse | null;
	published: { time: number; tests: Test[]; hidden: string[]; solution: boolean } | null;
	/** Whether the teacher has a copy, too. */
	begun: boolean;
}

export interface CopyRow {
	user: string;
	name: string;
	project: string | null;
	changed: number;
	over: boolean;
	open: boolean;
	/** What the teacher has asked for or got, during the working time. */
	share: { asked: boolean; until: number | null } | null;
	/** Whose copies this student works on as well. */
	with: string[];
	own: Result | null;
	check: Result | null;
}

export const titleOf = (course: { name: string; year: string }) => (course.year ? `${course.name}, ${course.year}` : course.name);

/** Opens the user's own copy of a task, or that of somebody they work with. */
export async function openCopy(task: string, shared?: string): Promise<void> {
	const { project } = await api<{ project: string }>('POST', `tasks/${task}/open${shared ? `?project=${shared}` : ''}`);
	await goto(`#/s/${project}`);
}

/** 2 comes before 10. */
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

async function filesOf(path: string): Promise<{ files: Map<string, Uint8Array>; content: Imported }> {
	const answer = await api<Record<string, string>>('GET', path);
	const files = new Map(Object.entries(answer).map(([name, data]) => [name, fromBase64(data)]));
	return { files, content: readFiles(files) };
}

const isTest = (path: string, text: string) => path.endsWith('.java') && analyse(text).isTest;

export const copyFiles = async (project: string) => (await filesOf(`projects/${project}/files`)).files;

/** A JVM of its own, for tests without an open project. */
export class TestBench {
	#jars = '';
	private constructor(
		private readonly session: Session,
		private readonly junit: Record<string, Uint8Array>
	) {}

	static async start(): Promise<TestBench> {
		const [runtime, junit] = await Promise.all([getRuntime(() => {}), loadJUnit()]);
		const session = await JavaSession.start({ runtime, libraries: { ...junit }, windows: new JavaWindows({ container: document.createElement('div') }) });
		return new TestBench(session, junit);
	}

	close() {
		this.session.close();
	}

	async compile(content: Imported, withTests: boolean): Promise<{ success: boolean; diagnostics: Diagnostic[]; classFiles: ClassFiles }> {
		const jars = [...content.binaries].filter(([path]) => path.toLowerCase().endsWith('.jar')).map(([path, data]) => [path.slice(path.lastIndexOf('/') + 1), data] as const);
		const key = jars.map(([name, data]) => `${name}:${data.length}`).join();
		if (key !== this.#jars) {
			await this.session.setLibraries({ ...this.junit, ...Object.fromEntries(jars) });
			this.#jars = key;
		}
		return this.session.compile(Object.fromEntries([...content.texts].filter(([path, text]) => path.endsWith('.java') && (withTests || !isTest(path, text)))));
	}

	/** Runs all tests on what a student has made. */
	async check(content: Imported, tests: Test[], classes: ClassFiles): Promise<TestResult[]> {
		const { success, classFiles } = await this.compile(content, false);
		if (!success) return [];
		await this.session.loadClasses({ ...classFiles, ...classes });
		return resultsFor(tests, await runTests(this.session, tests.map((test) => test.class)));
	}

	run = (classes: string[]) => runTests(this.session, classes);
}

export interface Prepared {
	tests: Test[];
	results: TestResult[];
	/** The class files of the tests, and what they use besides the solution. */
	classes: ClassFiles;
	errors: Diagnostic[];
	/** Tests that are in the project, but not in its solution, where they belong. */
	left: string[];
}

/** Compiles the solution with its tests and tries them out. Without a solution, the tests are in the project. */
export async function prepareTests({ project, solution }: { project: string; solution: string | null }): Promise<Prepared> {
	const testsIn = (content: Imported) => [...content.texts].filter(([path, text]) => isTest(path, text));
	const { content } = await filesOf(`projects/${solution ?? project}/files`);
	const testFiles = testsIn(content);
	const left = solution ? testsIn((await filesOf(`projects/${project}/files`)).content).flatMap(([path]) => (content.texts.has(path) ? [] : [path])) : [];
	if (!testFiles.length) return { tests: [], results: [], classes: {}, errors: [], left };
	const bench = await TestBench.start();
	try {
		const { success, diagnostics, classFiles } = await bench.compile(content, true);
		if (!success) return { tests: [], results: [], classes: {}, errors: diagnostics.filter((d) => d.kind === 'error'), left };
		const names = testFiles.map(([path, text]) => binaryName(path, analyse(text)));
		const classes = Object.fromEntries(Object.entries(classFiles).filter(([name]) => names.includes(name.replace(/\$.*/, ''))));
		return { ...testsOf(await bench.run(names)), classes, errors: [], left };
	} finally {
		bench.close();
	}
}

export async function publish(task: string, prepared: Prepared, hidden: string[]): Promise<void> {
	const classes = Object.fromEntries(Object.entries(prepared.classes).map(([name, data]) => [name, toBase64(data)]));
	await api('POST', `tasks/${task}/publish`, { list: prepared.tests, hidden, classes });
}

/** Runs all tests again, on the state that each copy had at the end of the working time. */
export async function checkCopies(task: string, projects: string[], onProgress: (done: number) => void): Promise<void> {
	const { list, classes = {} } = await api<{ list: Test[]; classes?: Record<string, string> }>('GET', `tasks/${task}/tests`);
	const files = Object.fromEntries(Object.entries(classes).map(([name, data]) => [name, fromBase64(data)]));
	const bench = await TestBench.start();
	try {
		for (const [done, project] of projects.entries()) {
			onProgress(done);
			const { content } = await filesOf(`projects/${project}/due`);
			await api('PUT', `projects/${project}/check`, { hash: await hashSources(content.texts), results: await bench.check(content, list, files) });
		}
	} finally {
		bench.close();
	}
}

/** "Sept 2026" is in the school year 2026/27. */
export function schoolYear(date = new Date()): string {
	const first = date.getMonth() >= 6 ? date.getFullYear() : date.getFullYear() - 1;
	return `${first}/${String(first + 1).slice(2)}`;
}
