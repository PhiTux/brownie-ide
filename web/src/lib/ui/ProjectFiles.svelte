<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Workspace } from '../workspace.svelte';
	import { contextMenu } from './contextMenu';
	import Close from './icons/Close.svelte';

	/** What a project holds besides its classes: texts, pictures, JARs. */
	let { workspace, open, remove }: { workspace: Workspace; /** Opens the menu of a file. Missing: not allowed, as below. */ open?: (path: string, anchor: HTMLElement) => void; remove?: (path: string) => void } = $props();
	const files = $derived([...workspace.textFiles.map((path) => ({ path, text: true })), ...workspace.binaryFiles.map((path) => ({ path, text: false }))].sort((a, b) => a.path.localeCompare(b.path)));
</script>

{#if files.length}
	<ul aria-label={m.files_other()}>
		{#each files as { path, text } (path)}
			<li {@attach open && contextMenu((anchor) => open(path, anchor))}>
				{#if text}<button type="button" class="open" aria-current={workspace.active === path ? 'true' : undefined} onclick={() => (workspace.active = path)}>{path}</button>
				{:else}<span>{path}</span>{/if}
				{#if remove}<button type="button" class="remove" aria-label={m.file_delete_name({ name: path })} title={m.file_delete()} onclick={() => remove(path)}><Close /></button>{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	ul {
		display: flex;
		max-height: 142px;
		margin: 0;
		padding: 2px;
		flex: none;
		flex-wrap: wrap;
		gap: 8px;
		overflow-y: auto;
		list-style: none;
	}
	li {
		display: flex;
		max-width: 100%;
		min-height: 38px;
		align-items: stretch;
		overflow: hidden;
		border: 1px solid var(--button-line);
		border-radius: 10px;
		background: var(--button);
		font-size: 15px;
	}
	span,
	.open {
		padding: 0 12px;
		align-content: center;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	button {
		border: 0;
		background: transparent;
		cursor: pointer;
	}
	button:hover {
		background: var(--button-hover);
	}
	button:focus-visible {
		outline-offset: -3px;
	}
	.open[aria-current] {
		color: var(--accent);
		font-weight: 600;
	}
	.remove {
		display: inline-flex;
		width: 38px;
		flex: none;
		align-items: center;
		justify-content: center;
		border-left: 1px solid var(--button-line);
	}
	.remove:hover {
		color: var(--error);
	}
</style>
