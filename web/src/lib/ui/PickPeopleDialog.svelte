<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import Dialog from './Dialog.svelte';
	import PickSeveral from './PickSeveral.svelte';

	let { title, people, ondone, onclose }: { title: string; people: User[]; ondone: (ids: string[]) => void; onclose: () => void } = $props();
	let chosen = $state.raw<string[]>([]);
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
		<PickSeveral label={m.people_pick()} autofocus options={people.map((p) => ({ value: p.id, text: p.name, hint: p.login }))} bind:chosen dropText={(name) => m.people_drop({ name })} />
	{:else}<p class="muted">{m.people_none()}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!chosen.length}>{m.people_add({ count: chosen.length })}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
