import type { AssignedTests } from '../workspace.svelte';
import { decryptClasses, sign, type Test, type TestResult } from '../tests';
import { api, ApiError, fromBase64, toBase64 } from './api';
import type { Connection } from './connection.svelte';
import type { TaskFile } from './teaching';

export interface Result {
	time: number;
	hash: string;
	results: TestResult[];
}

/** The task of a copy, as the student has it. */
export interface CopyInfo {
	task: string;
	title: string;
	text: string;
	files: TaskFile[];
	/** A software project: students may invite each other. */
	team: boolean;
	course: string;
	due: number | null;
	over: boolean;
	solution: boolean;
	tests: Test[];
	hidden: number;
	result: Result | null;
	conflicts: string[];
}

export class CopyTask implements AssignedTests {
	info = $state.raw<CopyInfo>()!;
	readonly tests = $derived(this.info.tests);
	readonly results = $derived(this.info.result?.results ?? []);

	private constructor(readonly connection: Connection) {}

	static async load(connection: Connection): Promise<CopyTask> {
		const task = new CopyTask(connection);
		await task.refresh();
		return task;
	}

	async refresh(): Promise<void> {
		this.info = await api<CopyInfo>('GET', `projects/${this.connection.id}/task`);
	}

	/** Gets the tests, for the state with this hash. */
	async fetch(hash: string) {
		const path = `projects/${this.connection.id}`;
		if (!(await this.connection.flush())) throw new ApiError('offline');
		const { run, key, data, tests } = await api<{ run: string; key: string; data: string; tests: Test[] }>('POST', `${path}/tests`, { hash });
		const secret = fromBase64(key);
		return {
			tests,
			classes: await decryptClasses(secret, fromBase64(data)),
			finish: async (list: TestResult[]) => {
				const results = JSON.stringify(list);
				await api('POST', `${path}/results`, { run, results, signature: toBase64(await sign(secret, `${run}\n${hash}\n${results}`)) });
				await this.refresh();
			}
		};
	}

	async settle(path: string): Promise<void> {
		await api('DELETE', `projects/${this.connection.id}/conflicts`, { path });
		await this.refresh();
	}
}
