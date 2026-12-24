<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	let { title, name, year, action, ondone, onclose }: { title: string; name: string; year: string; action: string; ondone: (name: string, year: string) => Promise<void>; onclose: () => void } = $props();
	// svelte-ignore state_referenced_locally
	let data = $state({ name, year });
	let problem = $state('');
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() =>
		ondone(data.name, data.year).then(
			() => onclose(),
			(error) => (problem = explain(error))
		)}
>
	<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
	<label class="field">{m.course_name()}<input class="input" autofocus required maxlength="100" {...noFill} placeholder={m.course_name_example()} bind:value={data.name} /></label>
	<label class="field">{m.course_year()}<input class="input" maxlength="20" {...noFill} bind:value={data.year} /></label>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary">{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
