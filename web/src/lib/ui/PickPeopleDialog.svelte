<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';

	let { title, people, ondone, onclose }: { title: string; people: User[]; ondone: (ids: string[]) => void; onclose: () => void } = $props();
	let chosen = $state<string[]>([]);
	const options = $derived(people.filter((p) => !chosen.includes(p.id)).map((p) => ({ value: p.id, text: p.name, hint: p.login })));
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
	{#if people.length}
		<Combobox label={m.people_pick()} autofocus {options} onchoose={(id) => chosen.push(id)} />
		<ul>
			{#each chosen as id (id)}
				{const name = $derived(people.find((p) => p.id === id)?.name ?? '')}
				<li>{name}<button type="button" class="link-button" aria-label={m.people_drop({ name })} onclick={() => (chosen = chosen.filter((other) => other !== id))}>{m.action_remove()}</button></li>
			{/each}
		</ul>
	{:else}<p class="muted">{m.people_none()}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!chosen.length}>{m.people_add({ count: chosen.length })}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	ul {
		max-height: 40vh;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		overflow-wrap: anywhere;
	}
</style>
