<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder, ServerEntry } from '../account/projects';
	import { byName } from '../account/teaching';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';
	import { folderPath } from './FolderDialog.svelte';
	import ProjectTree from './ProjectTree.svelte';

	interface Props {
		title: string;
		/** One paragraph or several. */
		text?: string | string[];
		action: string;
		projects: ServerEntry[];
		folders: Folder[];
		/** Shows the folders as well, for who knows where it is but not its name. */
		browse?: boolean;
		ondone: (project: ServerEntry) => void;
		onclose: () => void;
	}
	let { title, text, action, projects, folders, browse = false, ondone, onclose }: Props = $props();
	let chosen = $state('');
	const options = $derived(projects.map((project) => ({ value: project.id, text: project.name, hint: [folderPath(folders, project.folder), ...project.courses].filter(Boolean).join(' · ') })).sort((a, b) => byName(a.hint, b.hint) || byName(a.text, b.text)));
	const found = $derived(projects.find((project) => project.id === chosen));
</script>

<Dialog
	{title}
	width={browse ? '560px' : undefined}
	{onclose}
	onsubmit={() => {
		if (!found) return;
		ondone(found);
		onclose();
	}}
>
	{#each [text ?? []].flat() as paragraph (paragraph)}<p>{paragraph}</p>{/each}
	{#if projects.length}<Combobox label={m.project_pick()} autofocus {options} bind:value={chosen} />{:else}<p>{m.pick_project_none()}</p>{/if}
	{#if browse && projects.length}
		<div class="field">{m.pick_project_folders()}<ProjectTree {folders} {projects} bind:chosen /></div>
	{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!found}>{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
