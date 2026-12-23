<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { ApiError, explain } from '#lib/account/api.js';
	import { CopyTask } from '#lib/account/task.svelte.js';
	import { Connection } from '#lib/account/connection.svelte.js';
	import Opening from '#lib/ui/Opening.svelte';
	import WorkspaceView from '#lib/ui/Workspace.svelte';

	let connection = $state.raw<Connection | null>(null);
	/** The same, before it is there. */
	let early = $state.raw<Connection>();
	let task = $state.raw<CopyTask>();
	let problem = $state('');

	$effect(() => {
		let current = true;
		const opening = Connection.open(page.params.id!, (connection) => (early = connection));
		const opened = untrack(() => early);
		connection = null;
		problem = '';
		opening
			.then(async (result) => ({ result, copy: result.info.kind === 'copy' ? await CopyTask.load(result) : undefined }))
			.then(
				({ result, copy }) => {
					if (!current) return;
					task = copy;
					connection = result;
				},
				(error) => {
					if (!current) return;
					problem = error instanceof ApiError && error.code === 'not-found' ? m.project_closed() : explain(error);
					if (error instanceof ApiError && error.code === 'login') void account.refresh();
				}
			);
		return () => {
			current = false;
			void opened?.close();
		};
	});
</script>

{#if connection && connection.state !== 'closed'}
	{#key connection}<WorkspaceView project={connection.project} {connection} {task} />{/key}
{:else}
	<Opening text={connection ? m.project_closed() : problem || (early?.blocked ? m.project_blocked() : m.project_opening())} />
{/if}
