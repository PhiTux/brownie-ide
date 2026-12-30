<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { TaskFile } from '../account/teaching';
	import Markdown from './Markdown.svelte';
	import MarkdownField from './MarkdownField.svelte';
	import TaskFiles from './TaskFiles.svelte';

	/** The text of a task with its PDFs, which its teachers can change on the spot. limit: how high it may be. */
	let { task, title, text, files, limit, onsaved }: { task: string; title: string; text: string; files: TaskFile[]; limit: string; onsaved: () => void } = $props();
	let editing = $state(false);
	let draft = $state('');
	let problem = $state('');
	let busy = $state(false);
	const changed = $derived(editing && draft.trim() !== text);

	const send = () => api('PATCH', `tasks/${task}`, { text: draft });
	async function save() {
		busy = true;
		problem = '';
		try {
			if (changed) await send();
			editing = false;
			onsaved();
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
	// Whoever leaves the page has not cancelled.
	onDestroy(() => {
		if (changed && !busy) void send().catch(() => {});
	});
</script>

<svelte:window
	onbeforeunload={(e) => {
		if (changed) e.preventDefault();
	}}
/>

<div class="task-text">
	{#if editing}
		<MarkdownField label={m.task_text()} placeholder={m.task_text_placeholder()} autofocus bind:value={draft} />
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		<div class="actions">
			<button type="button" class="button small primary" disabled={busy} onclick={save}>{m.action_save()}</button>
			<button type="button" class="button small" disabled={busy} onclick={() => (editing = false)}>{m.action_cancel()}</button>
		</div>
	{:else}
		{#if text}<Markdown {text} {limit} />{/if}
		<button
			type="button"
			class="link-button"
			aria-label={`${text ? m.task_text_edit() : m.task_text_add()}: ${title}`}
			onclick={() => {
				draft = text;
				problem = '';
				editing = true;
			}}>{text ? m.task_text_edit() : m.task_text_add()}</button
		>
	{/if}
	<TaskFiles {task} {files} onchanged={onsaved} />
</div>

<style>
	.task-text {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 4px;
	}
	.link-button {
		min-height: 32px;
		align-self: flex-start;
		font-size: 15px;
	}
	.actions {
		display: flex;
		gap: 10px;
		margin-top: 6px;
	}
</style>
