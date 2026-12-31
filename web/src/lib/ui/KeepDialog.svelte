<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { listProjects, type Folder } from '../account/projects';
	import { account } from '../account/user.svelte';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';
	import { folderOptions } from './FolderDialog.svelte';

	/** Makes a private project of a task of a course, and shows where it is. */
	let { task, name, onclose }: { task: string; name: string; onclose: () => void } = $props();
	let folders = $state.raw<Folder[] | null>(null);
	let chosen = $state('');
	let problem = $state('');
	let busy = $state(false);
	listProjects().then(
		(answer) => (folders = answer.folders),
		(error) => (problem = explain(error))
	);

	async function submit() {
		if (!folders || busy) return;
		busy = true;
		problem = '';
		try {
			const folder = chosen || null;
			await api('POST', `tasks/${task}/private`, { folder });
			account.chooseFolder(folder);
			await goto('#/projects');
			onclose();
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog title={m.task_keep()} {onclose} onsubmit={submit}>
	<p>{m.task_keep_text({ name, projects: m.nav_my_projects() })}</p>
	{#if folders?.length}<Combobox label={m.folder_target()} options={folderOptions(folders)} bind:value={chosen} />{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!folders || busy}>{m.task_keep_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
