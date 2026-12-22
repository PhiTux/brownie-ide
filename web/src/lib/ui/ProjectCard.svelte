<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Summary } from '../project/store';
	import { dayOf } from './dates';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import ProjectPicture from './ProjectPicture.svelte';

	let { href, name, changed, summary, folder, onmenu }: { href: string; name: string; changed: number; summary: Partial<Summary>; folder?: string; onmenu: (anchor: HTMLElement) => void } = $props();
</script>

<li>
	<ProjectPicture places={summary.places ?? []} lines={summary.lines ?? []} />
	<div>
		<h3><a {href}>{name}</a></h3>
		<p>{m.home_classes({ count: summary.classes ?? 0 })}, {dayOf(changed)}</p>
		{#if folder}<p class="folder"><FolderIcon />{folder}</p>{/if}
	</div>
	<button type="button" aria-label={m.project_more({ name })} aria-haspopup="menu" onclick={(e) => onmenu(e.currentTarget)}><More /></button>
</li>

<style>
	li {
		position: relative;
		overflow: hidden;
		border-radius: 20px;
		background: var(--surface);
		list-style: none;
	}
	li:hover {
		box-shadow: var(--shadow);
	}
	div {
		padding: 16px 56px 18px 20px;
	}
	p {
		color: var(--muted);
		font-size: 15px;
	}
	.folder {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 2px;
	}
	h3 {
		font-size: 19px;
		overflow-wrap: anywhere;
	}
	a {
		color: inherit;
		font-weight: 700;
		text-decoration: none;
	}
	/* The whole card opens the project. */
	a::after {
		position: absolute;
		inset: 0;
		border-radius: 20px;
		content: '';
	}
	a:focus-visible {
		outline: none;
	}
	a:focus-visible::after {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
	button {
		position: absolute;
		right: 8px;
		bottom: 16px;
		display: inline-flex;
		width: 44px;
		height: 44px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 12px;
		background: transparent;
		cursor: pointer;
	}
	button:hover {
		background: var(--hover);
	}
</style>
