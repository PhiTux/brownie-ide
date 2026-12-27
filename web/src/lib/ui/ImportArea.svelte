<script lang="ts">
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import { explainImportError, importNotes, importProject, type Chosen } from '../project/import';
	import type { Project } from '../project/project';
	import DropArea from './DropArea.svelte';

	interface Props {
		create: (fill: (project: Project) => void) => Promise<string>;
		onopen: (id: string) => void;
		/** With an empty text before each import. */
		onproblem: (text: string) => void;
	}
	let { create, onopen, onproblem }: Props = $props();
	let picker: HTMLInputElement;

	export function pick() {
		picker.click();
	}

	async function importFiles(chosen: Chosen[] | Promise<Chosen[]>) {
		onproblem('');
		let files: Chosen[] = [];
		try {
			files = await chosen;
			if (files.length === 0) return;
			const { id, ...left } = await importProject(files, create, account.isTeacher);
			const notes = importNotes(left);
			if (notes) onproblem(notes);
			else onopen(id);
		} catch (error) {
			onproblem(explainImportError(error, files));
		}
	}
</script>

<DropArea text={m.home_drop()} ondropped={(files) => void importFiles(files)} />
<input
	type="file"
	accept=".zip,.jar,.java,.bluej,.txt,.py"
	multiple
	hidden
	bind:this={picker}
	onchange={() => {
		void importFiles([...(picker.files ?? [])].map((file) => ({ path: file.name, file })));
		picker.value = '';
	}}
/>
