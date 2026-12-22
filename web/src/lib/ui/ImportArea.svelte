<script lang="ts">
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import { explainImportError, importProject } from '../project/import';
	import type { Project } from '../project/project';

	interface Props {
		create: (fill: (project: Project) => void) => Promise<string>;
		onopen: (id: string) => void;
		/** With an empty text before each import. */
		onproblem: (text: string) => void;
	}
	let { create, onopen, onproblem }: Props = $props();
	let dragging = $state(false);
	let picker: HTMLInputElement;

	export function pick() {
		picker.click();
	}

	async function importFiles(files: File[]) {
		if (files.length === 0) return;
		onproblem('');
		try {
			const { id, unusable, tests } = await importProject(files, create, account.isTeacher);
			const notes = [unusable.length && m.import_unusable({ files: unusable.join(', ') }), tests.length && m.import_tests({ files: tests.join(', ') })].filter(Boolean);
			if (notes.length) onproblem(notes.join(' '));
			else onopen(id);
		} catch (error) {
			onproblem(explainImportError(error, files[0].name));
		}
	}
</script>

<svelte:window
	ondragover={(e) => {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragging = false;
	}}
	ondrop={(e) => {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragging = false;
		void importFiles([...e.dataTransfer.files]);
	}}
/>

<input
	type="file"
	accept=".zip,.jar,.java"
	multiple
	hidden
	bind:this={picker}
	onchange={() => {
		void importFiles([...(picker.files ?? [])]);
		picker.value = '';
	}}
/>
{#if dragging}<div class="drop">{m.home_drop()}</div>{/if}

<style>
	.drop {
		position: fixed;
		z-index: 1;
		inset: 14px;
		display: grid;
		place-items: center;
		border: 3px dashed var(--accent);
		border-radius: 24px;
		background: color-mix(in srgb, var(--surface) 88%, transparent);
		font-size: 28px;
		font-weight: 700;
		pointer-events: none;
	}
</style>
