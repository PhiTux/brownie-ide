<script lang="ts">
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	let { title, text, onconfirm, onclose }: { title: string; text: string; onconfirm: () => void; onclose: () => void } = $props();
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() => {
		onconfirm();
		onclose();
	}}
>
	<p>{text}</p>
	{#snippet actions()}
		<button class="button danger">{m.action_delete()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
