import { MAX_TASK_TEXT, type TaskParts } from '../project/import';
import { api, explain } from './api';
import type { TaskDetails, TaskFile } from './teaching';

/** Adds a PDF to the text of a task. One of the same name is replaced. */
export const uploadPdf = (task: string, name: string, data: Blob) => api<TaskFile[]>('POST', `tasks/${task}/files?name=${encodeURIComponent(name)}`, data);

/** What makes a project of a teacher a task, while it is written. */
export class TaskDraft {
	details = $state.raw<TaskDetails | null>(null);
	text = $state('');
	team = $state(false);
	files = $state.raw<TaskFile[]>([]);
	stored = $state<'saved' | 'saving' | 'failed'>('saved');
	problem = $state('');
	/** Counts changes, so that an older answer does not undo them. */
	#edits = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(readonly id: string) {}

	async refresh(): Promise<void> {
		const edits = this.#edits;
		try {
			const details = await api<TaskDetails>('GET', `tasks/${this.id}`);
			const newest = edits === this.#edits;
			if (newest) this.files = details.files;
			// What is being typed is newer.
			if (!this.details && newest) ({ text: this.text, team: this.team } = details);
			this.details = details;
		} catch (error) {
			this.problem = explain(error);
		}
	}

	/** Also what others have written meanwhile. */
	async load(): Promise<void> {
		if (this.stored === 'saved') this.details = null;
		await this.refresh();
	}

	async save(): Promise<void> {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		try {
			await api('PATCH', `tasks/${this.id}`, { text: this.text, team: this.team });
			this.problem = '';
			if (!this.#timer) this.stored = 'saved';
		} catch (error) {
			this.stored = 'failed';
			this.problem = explain(error);
		}
	}

	changed() {
		this.#edits++;
		this.stored = 'saving';
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.save(), 800);
	}

	changeFiles(files: TaskFile[]) {
		this.#edits++;
		this.files = files;
	}

	/** Without waiting any longer. */
	async flush(): Promise<void> {
		if (this.#timer) await this.save();
	}

	/** Returns the names of those it has now, and why others were not taken. */
	async addPdfs(pdfs: TaskParts['pdfs']): Promise<{ added: string[]; problems: string[] }> {
		const added: string[] = [];
		const problems: string[] = [];
		for (const { name, data } of pdfs) {
			try {
				this.changeFiles(await uploadPdf(this.id, name, data));
				added.push(name);
			} catch (error) {
				problems.push(`${name}: ${explain(error)}`);
			}
		}
		return { added, problems };
	}

	/** Puts a text in place of what there is, or below it. False: that would be too long. */
	async write(text: string, append: boolean): Promise<boolean> {
		const whole = append ? `${this.text.trimEnd()}\n\n${text}` : text;
		if (whole.length > MAX_TASK_TEXT) return false;
		this.#edits++;
		this.text = whole;
		this.stored = 'saving';
		await this.save();
		return true;
	}
}
