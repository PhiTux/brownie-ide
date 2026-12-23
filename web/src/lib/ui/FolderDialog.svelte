<script lang="ts" module>
	/** "Informatik / Vererbung" */
	export function folderPath(folders: Folder[], id: string | null): string {
		const folder = folders.find((other) => other.id === id);
		return folder ? [folderPath(folders, folder.parent), folder.name].filter(Boolean).join(' / ') : '';
	}
	/** All folders, after the choice of none. */
	export const folderOptions = (folders: Folder[]): Option[] => [
		{ value: '', text: m.folder_top() },
		...folders.map(({ id }) => ({ value: id, text: folderPath(folders, id) })).sort((a, b) => byName(a.text, b.text))
	];
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder } from '../account/projects';
	import { byName } from '../account/teaching';
	import Combobox, { type Option } from './Combobox.svelte';
	import Dialog from './Dialog.svelte';

	let { folders, current, ondone, onclose }: { folders: Folder[]; current: string | null; ondone: (folder: string | null) => void; onclose: () => void } = $props();
	// svelte-ignore state_referenced_locally
	let chosen = $state(current ?? '');
</script>

<Dialog
	title={m.folder_move()}
	{onclose}
	onsubmit={() => {
		ondone(chosen || null);
		onclose();
	}}
>
	<Combobox label={m.folder_target()} autofocus options={folderOptions(folders)} bind:value={chosen} />
	{#snippet actions()}
		<button class="button primary">{m.folder_move_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
