<script lang="ts">
	import type { Folder } from '../account/projects';
	import { m } from '../paraglide/messages';
	import { NO_FOLDER } from './FolderTree.svelte';

	/** The chosen folder with those it is in, as a heading in one line. If that is too long, the outer ones are cut off. */
	let { folders, chosen = $bindable(), all }: { folders: Folder[]; chosen: string | null; all: string } = $props();
	const path = $derived.by(() => {
		const result: Folder[] = [];
		for (let id = chosen; id; ) {
			const folder = folders.find((f) => f.id === id);
			if (!folder) break;
			result.unshift(folder);
			id = folder.parent;
		}
		return result;
	});
</script>

<div class="path">
	{#if path.length > 1}
		<!-- From right to left, so that it is cut off on the left; what is in it is not. Links, since a button could only be cut off as a whole. -->
		<span class="outer"><span>{#each path.slice(0, -1) as folder (folder.id)}<a href={location.hash || '#/'} onclick={(e) => (e.preventDefault(), (chosen = folder.id))}>{folder.name}</a><span aria-hidden="true">&nbsp;→&nbsp;</span>{/each}</span></span>
	{/if}
	<h1 class={{ none: chosen === NO_FOLDER }}>{chosen === NO_FOLDER ? m.folder_top() : (path.at(-1)?.name ?? all)}</h1>
</div>

<style>
	.path {
		display: flex;
		min-width: 0;
		max-width: 100%;
		align-items: baseline;
	}
	.outer {
		overflow: hidden;
		min-width: 0;
		flex: 0 1 auto;
		color: var(--muted);
		direction: rtl;
		font-size: 20px;
		text-overflow: ellipsis;
		white-space: pre;
	}
	.outer > span {
		direction: ltr;
		unicode-bidi: isolate;
	}
	a {
		color: inherit;
		font-weight: 400;
		text-decoration: none;
	}
	a:hover {
		color: var(--ink);
		text-decoration: underline;
	}
	a:focus-visible {
		outline-offset: -3px;
	}
	/* Always whole, even if it takes a second line. */
	h1 {
		max-width: 100%;
		flex: none;
		font-size: 28px;
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}
	.none {
		font-style: italic;
	}
</style>
