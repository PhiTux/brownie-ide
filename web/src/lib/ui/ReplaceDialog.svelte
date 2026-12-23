<script lang="ts">
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	let { files, ondone, onclose }: { files: string[]; ondone: (replace: boolean) => void; onclose: () => void } = $props();
	const done = (replace: boolean) => {
		ondone(replace);
		onclose();
	};
</script>

<Dialog title={m.import_exists()} {onclose} width="480px">
	<p>{m.import_exists_text()}</p>
	<ul>
		{#each files as file (file)}<li>{file}</li>{/each}
	</ul>
	{#snippet actions()}
		<button type="button" class="button primary" onclick={() => done(false)}>{m.import_keep()}</button>
		<button type="button" class="button danger" onclick={() => done(true)}>{m.import_replace()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	ul {
		max-height: 220px;
		margin: 0;
		padding-left: 20px;
		overflow: auto;
	}
</style>
