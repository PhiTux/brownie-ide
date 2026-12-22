<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder } from '../account/projects';
	import Dialog from './Dialog.svelte';

	let { folders, current, ondone, onclose }: { folders: Folder[]; current: string | null; ondone: (folder: string | null) => void; onclose: () => void } = $props();
	// svelte-ignore state_referenced_locally
	let chosen = $state(current ?? '');

	/** "Informatik / Vererbung" */
	function path(folder: Folder): string {
		const above = folders.find((other) => other.id === folder.parent);
		return above ? `${path(above)} / ${folder.name}` : folder.name;
	}
	const choices = $derived(folders.map((folder) => ({ id: folder.id, path: path(folder) })).sort((a, b) => a.path.localeCompare(b.path)));
</script>

<Dialog
	title={m.folder_move()}
	{onclose}
	onsubmit={() => {
		ondone(chosen || null);
		onclose();
	}}
>
	<label class="field">
		{m.folder_target()}
		<select class="input" bind:value={chosen}>
			<option value="">{m.folder_top()}</option>
			{#each choices as choice (choice.id)}<option value={choice.id}>{choice.path}</option>{/each}
		</select>
	</label>
	{#snippet actions()}
		<button class="button primary">{m.folder_move_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
