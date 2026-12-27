import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const binary = join(tmpdir(), 'brownie-e2e');
export const password = 'ein gutes Passwort';

/** A server with accounts of its own, for one worker. */
export class School {
	private constructor(
		readonly url: string,
		private readonly process: ChildProcess,
		private readonly directory: string,
		private readonly cookie: string
	) {}

	static async start(port: number): Promise<School> {
		const directory = mkdtempSync(join(tmpdir(), 'brownie-'));
		const process = spawn(binary, ['-addr', `localhost:${port}`, '-www', '../web/build', '-data', directory], { cwd: '../server' });
		const code = await new Promise<string>((resolve, reject) => {
			let log = '';
			process.stderr!.on('data', (data) => {
				log += data;
				const found = /enter the code (\w+)/.exec(log);
				if (found && log.includes('listening')) resolve(found[1]);
			});
			process.on('exit', () => reject(new Error(log)));
		});
		const url = `http://localhost:${port}`;
		const response = await fetch(`${url}/api/setup`, {
			method: 'POST',
			body: JSON.stringify({ code, school: 'Testschule', name: 'Lea Lehrkraft', login: 'lea', password, role: 'teacher' })
		});
		return new School(url, process, directory, response.headers.get('set-cookie')!.split(';')[0]);
	}

	async stop() {
		// It still saves the open projects, and keeps the port until then.
		const ended = new Promise((resolve) => this.process.once('exit', resolve));
		if (this.process.exitCode === null && this.process.kill()) await ended;
		rmSync(this.directory, { recursive: true, force: true });
	}

	/** Asks the server as the administrator, a teacher. */
	async api<T>(method: string, path: string, body?: unknown, cookie = this.cookie): Promise<T> {
		const response = await fetch(`${this.url}/api/${path}`, { method, body: JSON.stringify(body), headers: { cookie } });
		const answer = await response.json();
		if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(answer)}`);
		return answer;
	}

	/** Makes a project of the administrator, which can become a task. */
	async project(name: string): Promise<{ project: string; task: string }> {
		const { id: project } = await this.api<{ id: string }>('POST', 'projects', { name, state: '' });
		const { task } = await this.api<{ task: string }>('GET', `projects/${project}`);
		return { project, task };
	}

	/** Gives a copy to a course and shows it there. Returns that. */
	async assign(from: string, course: string, due: number | null): Promise<{ project: string; task: string }> {
		const { task } = await this.api<{ task: string }>('POST', `tasks/${from}/courses`, { course, due });
		await this.api('PUT', `tasks/${task}/courses/${course}`, { published: true });
		return { task, project: (await this.api<{ project: string }>('GET', `tasks/${task}`)).project };
	}

	/** Makes an account. The name is unique, so that tests don't meet. */
	async person(name: string, role: 'student' | 'teacher' = 'student'): Promise<{ id: string; name: string; login: string }> {
		const unique = `${name} ${Math.random().toString(36).slice(2, 7)}`;
		const [user] = await this.api<[{ id: string; name: string; login: string }]>('POST', 'users', [{ name: unique, role, password }]);
		return user;
	}

	/** Opens the app in a browser of its own, logged in. */
	async open(browser: Browser, login: string): Promise<Page> {
		const context = await browser.newContext({ baseURL: this.url, locale: 'de-DE' });
		const response = await context.request.post('/api/login', { data: { login, password }, headers: { origin: this.url } });
		expect(response.ok()).toBe(true);
		const page = await context.newPage();
		await page.goto('/');
		await page.getByRole('link', { name: 'Zur Übersicht' }).waitFor();
		return page;
	}
}

export const test = base.extend<object, { school: School }>({
	school: [
		async ({}, use, info) => {
			const school = await School.start(4200 + info.parallelIndex);
			await use(school);
			await school.stop();
		},
		{ scope: 'worker' }
	]
});

export { expect };

/** Picks something in a field that searches while one types. */
export async function choose(page: Page, label: string, text: string) {
	await page.getByRole('combobox', { name: label }).fill(text);
	await page.getByRole('option', { name: text }).first().click();
}

/** A class in the diagram, which the task may cover. */
export const classBox = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^(«.*» )?${name} (übersetzt|nicht übersetzt|Fehler)$`) });

/** Shows a file: by its tab, or else in Java by its class in the diagram. */
export async function openFile(page: Page, name: string) {
	const tab = page.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name, exact: true });
	const diagram = page.getByRole('button', { name: 'Klassendiagramm', exact: true });
	if (name.includes('.') || (await tab.count())) return tab.click();
	const covered = (await diagram.count()) > 0 && (await diagram.getAttribute('aria-current')) !== 'true';
	if (covered) await diagram.click();
	await classBox(page, name).click();
	if (covered) await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();
}

/** Playwright's global setup: builds the server once. */
export default function setup() {
	execFileSync('go', ['build', '-o', binary, '.'], { cwd: '../server' });
}
