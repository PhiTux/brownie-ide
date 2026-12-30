// What the user may do with the project that is open, whatever it is written in.

import { account } from './account/user.svelte';
import { api, ApiError } from './account/api';
import type { Connection } from './account/connection.svelte';
import { TaskDraft } from './account/draft.svelte';
import type { CopyTask } from './account/task.svelte';
import type { Project } from './project/project';

export interface Openable {
	project: Project;
	/** For a project on the server. */
	connection?: Connection;
	/** If it is a copy of one. */
	task?: CopyTask;
	/** That of a task, which can be tried out, but not changed. */
	solution?: { course: string; copy: string | null; compare: () => Promise<void> };
}

export class Opened {
	readonly project: Project;
	readonly connection?: Connection;
	readonly task?: CopyTask;
	readonly solution?: Openable['solution'];
	/** The text of the task that a teacher prepares here, and its PDFs. */
	readonly draft: TaskDraft | null;

	readonly canRename = $derived.by(() => (this.connection ? (this.connection.info.kind === 'private' && this.connection.info.mine) || (this.connection.info.kind === 'template' && account.isTeacher) : !this.solution));
	readonly mayChange = $derived.by(() => (this.connection ? this.connection.info.mayWrite : !this.solution));
	readonly mine = $derived.by(() => !this.connection || this.connection.info.mine);
	/** In a software project, all who work on it test it. */
	readonly team = $derived.by(() => !!this.task?.info.team);
	/** The task that a teacher prepares here: in the project itself or in its solution. */
	readonly teaches = $derived.by(() => (account.isTeacher && this.connection && this.connection.info.kind !== 'copy' ? this.connection.info.task : null));
	readonly isSolution = $derived.by(() => this.connection?.info.kind === 'solution');
	/** Students have nothing to read there without a text or a PDF, unless the teacher has changed a file that they have, too. */
	readonly hasTask = $derived.by(() => !!this.task && (account.isTeacher || !!this.task.info.text.trim() || this.task.info.files.length > 0 || this.task.info.conflicts.length > 0));
	readonly back = $derived.by(() => {
		if (this.solution) return account.isTeacher ? '#/tasks' : '#/';
		if (!this.connection) return '#/';
		const { kind, task, mine } = this.connection.info;
		// From their own copy, teachers go back to the course, as students do.
		if (account.isTeacher && kind === 'copy' && mine) return '#/tasks';
		if (account.isTeacher) return task && (kind === 'copy' || kind === 'template' || !mine) ? `#/tasks/${task}` : '#/';
		// Also what they have begun among the tasks of a course.
		return kind === 'copy' || this.connection.info.course ? '#/' : '#/projects';
	});

	/** What this is, and of which course; null: only in this browser. */
	readonly origin = $derived.by((): { kind: 'private' | 'template' | 'solution' | 'own' | 'student' | 'shared'; course: string | null } | null => {
		if (this.solution) return { kind: 'solution', course: this.solution.course };
		if (!this.connection) return null;
		const { kind, course, mine, student } = this.connection.info;
		if (kind !== 'copy') return { kind, course };
		return { kind: mine ? 'own' : account.isTeacher && student ? 'student' : 'shared', course };
	});

	/** True for a moment after a version was saved. */
	versionSaved = $state(false);
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor({ project, connection, task, solution }: Openable) {
		this.project = project;
		this.connection = connection;
		this.task = task;
		this.solution = solution;
		this.draft = this.teaches ? new TaskDraft(this.teaches) : null;
	}

	/** The server has to have the project before it makes something of it. */
	flushed = async () => {
		if (!(await this.connection!.flush())) throw new ApiError('offline');
	};

	/** Without an account there is no history, and everything is saved anyway. */
	async saveVersion(kind: 'saved' | 'compiled') {
		if (!this.connection?.info.mayWrite) return;
		await this.flushed();
		await api('POST', `projects/${this.connection.id}/versions`, { kind, label: '' });
		this.versionSaved = true;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => (this.versionSaved = false), 3000);
	}

	close() {
		void this.draft?.flush();
		clearTimeout(this.#timer);
	}
}
