<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { ServerEntry } from '../account/projects';
	import { byName } from '../account/teaching';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';

	interface Props {
		task: string;
		/** Of the project. */
		name: string;
		/** Projects that can become the solution. */
		candidates: ServerEntry[];
		/** Comes before the copy is made, such as saving. */
		before?: () => Promise<unknown>;
		ondone: (solution: string) => void;
		onclose: () => void;
	}
	let { task, name, candidates, before, ondone, onclose }: Props = $props();
	let from = $state('');
	let problem = $state('');
	let busy = $state(false);

	async function submit() {
		if (busy) return;
		busy = true;
		problem = '';
		try {
			await before?.();
			// A name has at most 100 characters.
			const { project } = await api<{ project: string }>('POST', `tasks/${task}/solution`, from ? { project: from } : { name: `${name.slice(0, 85)} (${m.task_solution()})` });
			onclose();
			ondone(project);
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog title={m.solution_new()} {onclose} onsubmit={submit}>
	<p>{m.solution_text()}</p>
	<Combobox
		label={m.solution_from()}
		options={[{ value: '', text: m.solution_from_copy() }, ...[...candidates].sort((a, b) => byName(a.name, b.name)).map((project) => ({ value: project.id, text: project.name }))]}
		bind:value={from}
	/>
	<p class="muted">{from ? m.solution_from_project_hint() : m.solution_from_copy_hint()}</p>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy}>{m.solution_new()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
