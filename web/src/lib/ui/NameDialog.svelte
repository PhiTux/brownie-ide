<script lang="ts">
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	let { title, current, action, ondone, onclose }: { title: string; current: string; action: string; ondone: (name: string) => void; onclose: () => void } = $props();
	const id = $props.id();
	// svelte-ignore state_referenced_locally
	let name = $state(current);
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() => {
		ondone(name.trim() || current);
		onclose();
	}}
>
	<div class="field">
		<label for={id}>{m.project_name()}</label>
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<input {id} class="input" autofocus maxlength="100" autocomplete="off" bind:value={name} onfocus={(e) => e.currentTarget.select()} />
	</div>
	{#snippet actions()}
		<button class="button primary">{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
