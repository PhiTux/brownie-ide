<script lang="ts">
	import { api } from '../account/api';
	import { TaskDraft } from '../account/draft.svelte';
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import { explainImportError, importNotes, importProject, type Chosen, type TaskParts } from '../project/import';
	import type { Project } from '../project/project';
	import DropArea from './DropArea.svelte';

	interface Props {
		/** Shown while files are dragged over the page. */
		text?: string;
		create: (fill: (project: Project) => void) => Promise<string>;
		onopen: (id: string) => void;
		/** With an empty text before each import. */
		onproblem: (text: string) => void;
	}
	let { text = m.home_drop(), create, onopen, onproblem }: Props = $props();
	let picker: HTMLInputElement;

	export function pick() {
		picker.click();
	}

	/** What came with the project for its text. Returns what went wrong. */
	async function describe(id: string, { text, pdfs }: TaskParts): Promise<string[]> {
		const { task } = await api<{ task: string }>('GET', `projects/${id}`);
		const draft = new TaskDraft(task);
		await draft.load();
		if (text) await draft.write(text, false);
		const { problems } = await draft.addPdfs(pdfs);
		return draft.problem ? [draft.problem, ...problems] : problems;
	}

	async function importFiles(chosen: Chosen[] | Promise<Chosen[]>) {
		onproblem('');
		let files: Chosen[] = [];
		try {
			files = await chosen;
			if (files.length === 0) return;
			const { id, parts, ...left } = await importProject(files, create, { keepTests: account.isTeacher, forTask: account.isTeacher });
			const notes = [importNotes(left), ...(parts ? await describe(id, parts) : [])].filter(Boolean).join(' ');
			if (notes) onproblem(notes);
			else onopen(id);
		} catch (error) {
			onproblem(explainImportError(error, files));
		}
	}
</script>

<DropArea {text} ondropped={(files) => void importFiles(files)} />
<input
	type="file"
	accept={`.zip,.jar,.java,.bluej,.txt,.py${account.isTeacher ? ',.md,.pdf' : ''}`}
	multiple
	hidden
	bind:this={picker}
	onchange={() => {
		void importFiles([...(picker.files ?? [])].map((file) => ({ path: file.name, file })));
		picker.value = '';
	}}
/>
