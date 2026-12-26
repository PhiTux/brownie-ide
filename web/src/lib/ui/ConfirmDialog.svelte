<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	/** action: what the button says, if it doesn't delete. disabled: something has to be chosen first. */
	let { title, text, action, disabled = false, onconfirm, onclose, children }: { title: string; text: string; action?: string; disabled?: boolean; onconfirm: () => void; onclose: () => void; children?: Snippet } = $props();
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
	{@render children?.()}
	{#snippet actions()}
		<button class={['button', action ? 'primary' : 'danger']} {disabled}>{action ?? m.action_delete()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
