<script lang="ts">
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	let { title, label = m.project_name(), current, action, problemWith, ondone, onclose }: { title: string; label?: string; current: string; action: string; /** Says why a name is not possible. */ problemWith?: (name: string) => string; ondone: (name: string) => void; onclose: () => void } = $props();
	const id = $props.id();
	// svelte-ignore state_referenced_locally
	let name = $state(current);
	let problem = $state('');
</script>

<Dialog
	{title}
	{onclose}
	onsubmit={() => {
		if (!name.trim() && !current) return;
		problem = problemWith?.(name.trim() || current) ?? '';
		if (problem) return document.getElementById(id)?.focus();
		ondone(name.trim() || current);
		onclose();
	}}
>
	<div class="field">
		<label for={id}>{label}</label>
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<input {id} class="input" autofocus maxlength="100" {...noFill} bind:value={name} onfocus={(e) => e.currentTarget.select()} aria-invalid={!!problem} aria-describedby="{id}-problem" />
		<span id="{id}-problem" class="error-text" role="status">{problem}</span>
	</div>
	{#snippet actions()}
		<button class="button primary">{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
