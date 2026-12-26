<script lang="ts" module>
	import { byName } from '../account/teaching';
	import { account, type Sort } from '../account/user.svelte';

	/** A copy of the list in this order, the newest first. */
	export function inOrder<T extends { changed: number; created: number }>(list: T[], sort: Sort, nameOf: (entry: T) => string): T[] {
		return list.toSorted((a, b) => (sort === 'name' ? 0 : b[sort] - a[sort]) || byName(nameOf(a), nameOf(b)));
	}
</script>

<script lang="ts">
	import type { View } from '../account/user.svelte';
	import { m } from '../paraglide/messages';

	/** How projects and tasks are listed: the view is the same for both, but not the order. */
	let { order }: { order: 'sort' | 'taskSort' } = $props();
	const views: { value: View; text: string; path: string }[] = [
		{ value: 'cards', text: m.view_cards(), path: 'M3 3h5.500v5.500H3zM11.500 3H17v5.500h-5.500zM3 11.500h5.500V17H3zM11.500 11.500H17V17h-5.500z' },
		{ value: 'rows', text: m.view_rows(), path: 'M3 5h14M3 10h14M3 15h14' }
	];
</script>

<div class="options">
	<select class="input" aria-label={m.sort_title()} title={m.sort_title()} value={account[order]} onchange={(e) => account.arrange({ [order]: e.currentTarget.value as Sort })}>
		<option value="changed">{m.sort_changed()}</option>
		<option value="created">{m.sort_created()}</option>
		<option value="name">{m.sort_name()}</option>
	</select>
	<div class="views" role="group" aria-label={m.view_title()}>
		{#each views as { value, text, path } (value)}
			<button type="button" aria-label={text} title={text} aria-pressed={account.view === value} onclick={() => account.arrange({ view: value })}>
				<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path} /></svg>
			</button>
		{/each}
	</div>
</div>

<style>
	.options {
		display: flex;
		gap: 10px;
	}
	.views {
		display: flex;
		border: 1px solid var(--strong);
		border-radius: 12px;
		background: var(--surface);
	}
	button {
		display: inline-flex;
		width: 44px;
		min-height: 42px;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 11px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	button:hover {
		background: var(--hover);
	}
	button[aria-pressed='true'] {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
		color: var(--accent);
	}
</style>
