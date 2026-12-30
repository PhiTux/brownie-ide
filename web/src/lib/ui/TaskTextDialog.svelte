<script lang="ts">
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	/** A Markdown file was dropped, but the task has a text already. */
	let { ondone, onclose }: { ondone: (append: boolean) => void; onclose: () => void } = $props();
	function done(append: boolean) {
		ondone(append);
		onclose();
	}
</script>

<Dialog title={m.task_text_there()} {onclose} width="480px">
	<p>{m.task_text_there_text()}</p>
	{#snippet actions()}
		<button type="button" class="button primary" onclick={() => done(true)}>{m.task_text_append()}</button>
		<button type="button" class="button danger" onclick={() => done(false)}>{m.import_replace()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
