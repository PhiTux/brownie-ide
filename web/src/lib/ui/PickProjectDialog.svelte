<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder, ServerEntry } from '../account/projects';
	import { byName } from '../account/teaching';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';
	import { folderPath } from './FolderDialog.svelte';

	interface Props {
		title: string;
		text?: string;
		action: string;
		projects: ServerEntry[];
		folders: Folder[];
		ondone: (project: ServerEntry) => void;
		onclose: () => void;
	}
	let { title, text, action, projects, folders, ondone, onclose }: Props = $props();
	let chosen = $state('');
	const options = $derived(projects.map((project) => ({ value: project.id, text: project.name, hint: [folderPath(folders, project.folder), ...project.courses].filter(Boolean).join(' · ') })).sort((a, b) => byName(a.hint, b.hint) || byName(a.text, b.text)));
	const found = $derived(projects.find((project) => project.id === chosen));
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() => {
		if (!found) return;
		ondone(found);
		onclose();
	}}
>
	{#if text}<p>{text}</p>{/if}
	{#if projects.length}<Combobox label={m.project_pick()} autofocus {options} bind:value={chosen} />{:else}<p>{m.pick_project_none()}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!found}>{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
