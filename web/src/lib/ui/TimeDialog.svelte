<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import Dialog from './Dialog.svelte';
	import DueField from './DueField.svelte';

	/** Asks until when students work on a task. */
	let { title, action, due, onsave, onclose }: { title: string; action: string; due: number | null; onsave: (due: number | null) => Promise<void>; onclose: () => void } = $props();
	// svelte-ignore state_referenced_locally
	let chosen = $state(due);
	let problem = $state('');
	let busy = $state(false);

	async function submit() {
		if (busy) return;
		busy = true;
		try {
			await onsave(chosen);
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog {title} {onclose} onsubmit={submit}>
	<DueField bind:due={chosen} />
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy}>{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
