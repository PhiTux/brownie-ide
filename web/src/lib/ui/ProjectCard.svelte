<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Summary } from '../project/store';
	import { dayOf } from './dates';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import { movable } from './move';
	import ProjectPicture from './ProjectPicture.svelte';

	let { id, href, name, changed, summary, folder, courses = [], solution = null, onmenu }: { id?: string; href: string; name: string; changed: number; summary: Partial<Summary>; folder?: string; courses?: string[]; solution?: string | null; onmenu: (anchor: HTMLElement) => void } = $props();
</script>

<li {@attach !!id && movable(id)}>
	<ProjectPicture places={summary.places ?? []} lines={summary.lines ?? []} />
	<div>
		<h3><a {href}>{name}</a></h3>
		<p>{m.home_classes({ count: summary.classes ?? 0 })}, {dayOf(changed)}</p>
		{#if courses.length}<p class="task">{m.card_task({ courses: courses.join(', ') })}</p>{/if}
		{#if solution}<a class="button small" href="#/s/{solution}">{m.task_solution()}</a>{/if}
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
	.task {
		color: var(--accent);
		font-weight: 600;
	}
	h3 {
		font-size: 19px;
		overflow-wrap: anywhere;
	}
	h3 a {
		color: inherit;
		font-weight: 700;
		text-decoration: none;
	}
	/* The whole card opens the project. */
	h3 a::after {
		position: absolute;
		inset: 0;
		border-radius: 20px;
		content: '';
	}
	h3 a:focus-visible {
		outline: none;
	}
	h3 a:focus-visible::after {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
	/* Above the link of the whole card. */
	.button {
		position: relative;
		z-index: 1;
		margin-top: 8px;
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
