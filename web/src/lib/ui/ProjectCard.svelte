<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Summary } from '../project/store';
	import { dayOf, momentOf } from './dates';
	import LanguageLabel from './LanguageLabel.svelte';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import { movable } from './move';
	import ProjectPicture from './ProjectPicture.svelte';

	let { id, href, name, changed, created, summary, folder, courses = [], solution = null, row = false, onmenu }: { id?: string; href: string; name: string; changed: number; /** Shown instead of when it was changed. */ created?: number; summary: Partial<Summary>; folder?: string; courses?: string[]; solution?: string | null; /** In one line, without the picture. */ row?: boolean; onmenu: (anchor: HTMLElement) => void } = $props();
</script>

<li class={{ row }} {@attach !!id && movable(id)}>
	{#if !row}<ProjectPicture language={summary.language} places={summary.places ?? []} lines={summary.lines ?? []} />{/if}
	<div class="about">
		<h3><a {href}>{name}</a></h3>
		<p class="what"><LanguageLabel language={summary.language} /> {summary.language === 'python' ? m.home_files({ count: summary.classes ?? 0 }) : m.home_classes({ count: summary.classes ?? 0 })}</p>
		<!-- A link as well, since it is above the one of the whole card to have a title. -->
		<p><a class="date" {href} tabindex="-1" title={m.card_moment({ time: momentOf(created ?? changed) })}>{created ? m.card_created({ day: dayOf(created) }) : m.card_changed({ day: dayOf(changed) })}</a></p>
		<div class="labels">
			{#if courses.length}<p class="task">{m.card_task({ courses: courses.join(', ') })}</p>{/if}
			{#if solution}<a class="button small" href="#/s/{solution}">{m.task_solution()}</a>{/if}
			{#if folder}<p class="folder"><FolderIcon />{folder}</p>{/if}
		</div>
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
	.about {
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
	.date {
		position: relative;
		z-index: 1;
		color: inherit;
		font-weight: inherit;
		text-decoration: none;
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
	.row,
	.row h3 a::after {
		border-radius: 14px;
	}
	.row .about {
		display: grid;
		min-height: 56px;
		grid-template-columns: minmax(0, 9fr) minmax(0, 3fr) minmax(0, 8fr) minmax(0, 11fr);
		align-items: center;
		gap: 2px 20px;
		padding-block: 8px;
	}
	.row h3 {
		font-size: 17px;
	}
	.row .labels {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 16px;
	}
	.row :is(.folder, .button) {
		margin-top: 0;
	}
	.row button {
		top: 6px;
		bottom: auto;
	}
	@media (max-width: 800px) {
		.row .about {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
