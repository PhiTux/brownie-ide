<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Question } from '../python/shared';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	/** What a program asks, as textinput() and numinput() of turtle do. */
	let { question, answer }: { question: Question; /** null: without one. */ answer: (text: string | null) => void } = $props();
	const id = $props.id();
	// svelte-ignore state_referenced_locally
	let text = $state(question.value);
	const problem = $derived.by(() => {
		const { problem } = question;
		if (!problem) return '';
		if ('limit' in problem) return problem.kind === 'small' ? m.python_ask_small({ limit: problem.limit }) : m.python_ask_large({ limit: problem.limit });
		return problem.kind === 'integer' ? m.python_ask_integer() : m.python_ask_number();
	});
</script>

<Dialog title={question.title || m.python_ask()} onclose={() => answer(null)} onsubmit={() => answer(text)}>
	<div class="field">
		<label for={id}>{question.prompt}</label>
		<!-- svelte-ignore a11y_autofocus (the program waits for what is typed here) -->
		<input {id} class="input" autofocus {...noFill} bind:value={text} onfocus={(e) => e.currentTarget.select()} aria-invalid={!!problem} aria-describedby="{id}-problem" />
		<span id="{id}-problem" class="error-text" role="status">{problem}</span>
	</div>
	{#snippet actions()}
		<button class="button primary">{m.python_ask_ok()}</button>
		<button type="button" class="button" onclick={() => answer(null)}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
