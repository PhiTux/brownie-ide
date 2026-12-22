<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { ApiError, explain } from '#lib/account/api.js';
	import { Connection } from '#lib/account/connection.svelte.js';
	import Opening from '#lib/ui/Opening.svelte';
	import WorkspaceView from '#lib/ui/Workspace.svelte';

	let connection = $state.raw<Connection | null>(null);
	let problem = $state('');

	$effect(() => {
		let current = true;
		const opening = Connection.open(page.params.id!);
		connection = null;
		problem = '';
		opening.then(
			(result) => {
				if (current) connection = result;
			},
			(error) => {
				if (!current) return;
				problem = error instanceof ApiError && error.code === 'not-found' ? m.project_closed() : explain(error);
				if (error instanceof ApiError && error.code === 'login') void account.refresh();
			}
		);
		return () => {
			current = false;
			void opening.then(
				(result) => result.close(),
				() => {}
			);
		};
	});
</script>

{#if connection && connection.state !== 'closed'}
	{#key connection}<WorkspaceView project={connection.project} {connection} />{/key}
{:else}
	<Opening text={connection ? m.project_closed() : problem || m.project_opening()} />
{/if}
