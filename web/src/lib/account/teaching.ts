// Courses and tasks, as teachers see them.

import * as Y from 'yjs';
import { analyse, binaryName } from '../java/source';
import { readFiles, type Imported } from '../project/bluej';
import { Project } from '../project/project';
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
	code: string | null;
	mayEdit: boolean;
	teachers: { id: string; name: string; substitute: boolean }[];
	members: { id: string; name: string; login: string; seen: number }[];
	tasks: { id: string; title: string; due: number | null }[];
}

export interface TaskCourse {
	id: string;
	name: string;
	year: string;
	due: number | null;
	showSolution: boolean;
}

export interface TaskEntry {
	id: string;
	title: string;
	/** A software project: students may invite each other. */
	team: boolean;
	published: boolean;
	courses: TaskCourse[];
}

export interface TaskDetails {
	id: string;
	title: string;
	text: string;
	team: boolean;
	/** The projects. */
	template: string;
	solution: string;
	changed: number;
	courses: TaskCourse[];
	published: { time: number; tests: Test[]; hidden: string[] } | null;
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

async function filesOf(path: string): Promise<{ files: Map<string, Uint8Array>; content: Imported }> {
	const answer = await api<Record<string, string>>('GET', path);
	const files = new Map(Object.entries(answer).map(([name, data]) => [name, fromBase64(data)]));
	return { files, content: readFiles(files) };
}

const stateOf = (fill: (project: Project) => void) => {
	const project = new Project();
	fill(project);
	return toBase64(Y.encodeStateAsUpdate(project.doc));
};

const isTest = (path: string, text: string) => path.endsWith('.java') && analyse(text).isTest;

/** Makes a task. from: a project of the teacher; its tests go to the solution only. */
export async function createTask(title: string, text: string, team: boolean, from: string | null): Promise<string> {
	let template = stateOf((project) => (project.name = title));
	let solution = template;
	if (from) {
		const { content } = await filesOf(`projects/${from}/files`);
		solution = stateOf((project) => project.fill(content, title));
		const texts = new Map([...content.texts].filter(([path, text]) => !isTest(path, text)));
		template = stateOf((project) => project.fill({ ...content, texts }, title));
	}
	return (await api<{ id: string }>('POST', 'tasks', { title, text, team, template, solution })).id;
}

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
}

/** Compiles the solution with its tests and tries them out. */
export async function prepareTests(solution: string): Promise<Prepared> {
	const { content } = await filesOf(`projects/${solution}/files`);
	const testFiles = [...content.texts].filter(([path, text]) => isTest(path, text));
	if (!testFiles.length) return { tests: [], results: [], classes: {}, errors: [] };
	const bench = await TestBench.start();
	try {
		const { success, diagnostics, classFiles } = await bench.compile(content, true);
		if (!success) return { tests: [], results: [], classes: {}, errors: diagnostics.filter((d) => d.kind === 'error') };
		const names = testFiles.map(([path, text]) => binaryName(path, analyse(text)));
		const classes = Object.fromEntries(Object.entries(classFiles).filter(([name]) => names.includes(name.replace(/\$.*/, ''))));
		return { ...testsOf(await bench.run(names)), classes, errors: [] };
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
