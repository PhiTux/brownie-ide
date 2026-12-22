<script lang="ts">
	import { page } from '$app/state';
	import { asset } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { openProject, type OpenProject } from '#lib/project/store.js';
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
	<main>
		<img src={asset('logo.webp')} alt="" width="64" height="64" />
		<p role="status">{opened === null ? m.project_missing() : m.project_opening()}</p>
		<a href="#/">{m.app_overview()}</a>
	</main>
{/if}

<style>
	main {
		display: flex;
		min-height: 100dvh;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 16px;
	}
</style>
