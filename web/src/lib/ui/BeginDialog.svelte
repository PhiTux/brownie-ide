<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { CourseTask } from '../account/teaching';
	import { momentOf } from './dates';
	import Dialog from './Dialog.svelte';
	import Markdown from './Markdown.svelte';
	import TaskFiles from './TaskFiles.svelte';

	/** What a task is about, before a student begins it. onbegin: with the copy of somebody else, to work on that. */
	let { task, onbegin, onclose }: { task: CourseTask; onbegin: (shared?: string) => void; onclose: () => void } = $props();
	const due = $derived(!task.due ? m.task_no_due() : task.due > Date.now() ? m.task_until({ time: momentOf(task.due) }) : m.task_over({ time: momentOf(task.due) }));
</script>

<Dialog title={task.title} width="620px" {onclose} onsubmit={() => onbegin()}>
	<p class="muted">{due}</p>
	{#if task.text}<Markdown text={task.text} />{/if}
	{#if task.files.length}<TaskFiles task={task.task} files={task.files} />{/if}
	{#if !task.text && !task.files.length}<p>{m.task_no_text()}</p>{/if}
	{#snippet actions()}
		{#each task.shared as other (other.project)}<button type="button" class="button primary" onclick={() => onbegin(other.project)}>{m.task_join_in({ name: other.owner })}</button>{/each}
		<button class={['button', !task.shared.length && 'primary']}>{task.shared.length ? m.task_begin_own() : m.task_begin()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
