<script lang="ts">
	import type { Folder, ServerEntry } from '../account/projects';
	import { byName } from '../account/teaching';
	import { m } from '../paraglide/messages';
	import { isIn } from './FolderTree.svelte';
	import LanguageLabel from './LanguageLabel.svelte';
	import FolderIcon from './icons/Folder.svelte';

	/** The folders of the user with the projects in them, to choose one. */
	let { folders, projects, chosen = $bindable() }: { folders: Folder[]; projects: ServerEntry[]; chosen: string } = $props();
	let open = $state<string[]>([]);
	const count = (folder: string) => projects.filter((project) => isIn(folders, project.folder, folder)).length;
	const toggle = (id: string) => (open = open.includes(id) ? open.filter((other) => other !== id) : [...open, id]);
</script>

{#snippet level(parent: string | null)}
	<ul>
		{#each folders.filter((folder) => folder.parent === parent).sort((a, b) => byName(a.name, b.name)) as folder (folder.id)}
			{const isOpen = $derived(open.includes(folder.id))}
			<li>
				<button type="button" aria-expanded={isOpen} onclick={() => toggle(folder.id)}>
					<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class={{ open: isOpen }}><path d="M4 2 8 6 4 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
					<FolderIcon /><span class="name">{folder.name}</span><span class="muted">{count(folder.id)}</span>
				</button>
				{#if isOpen}{@render level(folder.id)}{/if}
			</li>
		{/each}
		{#each projects.filter((project) => project.folder === parent).sort((a, b) => byName(a.name, b.name)) as project (project.id)}
			<li>
				<button type="button" class={['project', { chosen: project.id === chosen }]} aria-pressed={project.id === chosen} onclick={() => (chosen = project.id)}>
					<span class="name">{project.name}</span>{#if project.summary.language === 'python'}<LanguageLabel language="python" />{/if}{#if project.courses.length}<span class="muted">{project.courses.join(', ')}</span>{/if}
				</button>
			</li>
		{/each}
	</ul>
{/snippet}

<div class="tree" role="group" aria-label={m.pick_project_folders()}>{@render level(null)}</div>

<style>
	.tree {
		max-height: min(300px, 32dvh);
		padding: 5px;
		overflow: auto;
		border: 1px solid var(--strong);
		border-radius: 12px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul ul {
		padding-left: 20px;
	}
	button {
		display: flex;
		width: 100%;
		min-height: 40px;
		align-items: center;
		gap: 9px;
		padding: 4px 10px;
		border: 0;
		border-radius: 9px;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	button:not(.chosen):hover {
		background: var(--hover);
	}
	button:focus-visible {
		outline-offset: -3px;
	}
	/* Below the names of the folders next to it. */
	.project {
		padding-left: 31px;
	}
	.chosen {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
		font-weight: 700;
	}
	.name {
		min-width: 0;
		flex: 1;
		overflow-wrap: anywhere;
	}
	.muted {
		font-size: 15px;
		font-weight: 400;
	}
	svg.open {
		transform: rotate(90deg);
	}
</style>
