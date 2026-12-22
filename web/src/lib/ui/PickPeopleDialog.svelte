<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import Dialog from './Dialog.svelte';

	let { title, people, ondone, onclose }: { title: string; people: User[]; ondone: (ids: string[]) => void; onclose: () => void } = $props();
	let search = $state('');
	let chosen = $state<string[]>([]);
	const shown = $derived(people.filter((p) => `${p.name} ${p.login}`.toLowerCase().includes(search.trim().toLowerCase())));
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() => {
		if (!chosen.length) return;
		ondone(chosen);
		onclose();
	}}
>
	<!-- svelte-ignore a11y_autofocus (a dialog the user opened to search here) -->
	<input class="input" type="search" autofocus placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
	<div class="list">
		{#each shown as person (person.id)}<label class="check"><input type="checkbox" value={person.id} bind:group={chosen} />{person.name} <span class="muted">{person.login}</span></label>{/each}
		{#if !shown.length}<p class="muted">{m.people_none()}</p>{/if}
	</div>
	{#snippet actions()}
		<button class="button primary" disabled={!chosen.length}>{m.people_add({ count: chosen.length })}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	.list {
		height: 300px;
		overflow: auto;
		padding: 0 4px;
	}
	.check {
		min-height: 40px;
	}
</style>
