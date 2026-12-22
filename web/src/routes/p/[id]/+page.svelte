<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { openProject, type OpenProject } from '#lib/project/store.js';
	import Opening from '#lib/ui/Opening.svelte';
	import WorkspaceView from '#lib/ui/Workspace.svelte';

	let opened = $state.raw<OpenProject | null | undefined>();

	$effect(() => {
		let current = true;
		const opening = openProject(page.params.id!);
		opened = undefined;
		opening.then(
			(result) => {
				if (current) opened = result;
			},
			(error) => {
				console.error(error);
				if (current) opened = null;
			}
		);
		return () => {
			current = false;
			void opening.then((result) => result?.close());
		};
	});
</script>

{#if opened}
	{#key opened}<WorkspaceView project={opened.project} />{/key}
{:else}
	<Opening text={opened === null ? m.project_missing() : m.project_opening()} />
{/if}
