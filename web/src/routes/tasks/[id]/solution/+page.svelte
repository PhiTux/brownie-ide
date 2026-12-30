<script lang="ts">
	import { applyUpdate } from 'yjs';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { api, ApiError, explain, fromBase64 } from '#lib/account/api.js';
	import { copyFiles } from '#lib/account/teaching.js';
	import { Project } from '#lib/project/project.js';
	import Opening from '#lib/ui/Opening.svelte';
	import SolutionView from '#lib/ui/SolutionView.svelte';
	import ProjectView from '#lib/ui/OpenProject.svelte';

	/** The released solution of a task. It is only here, so nothing can be saved. */
	let opened = $state.raw<{ project: Project; course: string; copy: string | null } | null>(null);
	let problem = $state('');
	/** What the user has written, to compare. */
	let mine = $state.raw<Map<string, Uint8Array> | null>(null);

	$effect(() => {
		let current = true;
		const project = new Project();
		opened = null;
		mine = null;
		problem = '';
		api<{ state: string; course: string; copy: string | null }>('GET', `tasks/${page.params.id}/solution`).then(
			({ state, course, copy }) => {
				if (!current) return;
				applyUpdate(project.doc, fromBase64(state));
				project.placeAll();
				opened = { project, course, copy };
			},
			(error) => {
				if (current) problem = error instanceof ApiError && error.code === 'not-found' ? m.solution_closed() : explain(error);
			}
		);
		return () => {
			current = false;
			project.doc.destroy();
		};
	});
</script>

{#if opened}
	{const { project, course, copy } = $derived(opened)}
	{#key project}<ProjectView {project} solution={{ course, copy, compare: async () => void (mine = await copyFiles(copy!)) }} />{/key}
	{#if mine}
		{const files = $derived(mine)}
		<SolutionView texts={Object.fromEntries(project.sources())} mine={(path) => new TextDecoder().decode(files.get(path))} onclose={() => (mine = null)} />
	{/if}
{:else}<Opening text={problem || m.project_opening()} />{/if}
