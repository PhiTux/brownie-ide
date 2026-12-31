<script lang="ts">
	import { goto } from '$app/navigation';
	import { onDestroy } from 'svelte';
	import type { Doc } from 'yjs';
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import type { TaskDraft } from '../account/draft.svelte';
	import { titleOf, type TaskCourse, type TaskDetails } from '../account/teaching';
	import { momentOf } from './dates';
	import MarkdownField from './MarkdownField.svelte';
	import PublishState from './PublishState.svelte';
	import TaskFiles from './TaskFiles.svelte';
	import TaskFlow from './TaskFlow.svelte';

	/** What makes a project of a teacher a task. before: saves the project; doc: what is in it. */
	let { draft, before, doc }: { draft: TaskDraft; before: () => Promise<unknown>; doc: Doc } = $props();
	const { id, details: task, stored } = $derived(draft);
	let problem = $state('');
	let flow = $state.raw<{ mode: 'assign' | 'publish'; course?: string } | null>(null);
	const refresh = () => draft.refresh();
	// svelte-ignore state_referenced_locally
	void draft.load();
	onDestroy(() => void draft.flush());

	// Whether something is to be published may change with each change.
	$effect(() => {
		let wait: ReturnType<typeof setTimeout>;
		const later = () => {
			clearTimeout(wait);
			wait = setTimeout(() => before().then(refresh, () => {}), 1500);
		};
		doc.on('update', later);
		return () => {
			clearTimeout(wait);
			doc.off('update', later);
		};
	});

	async function start(mode: 'assign' | 'publish', course?: string) {
		problem = '';
		try {
			await draft.flush();
			await before();
			flow = { mode, course };
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<svelte:window
	onbeforeunload={(e) => {
		if (stored !== 'saved') e.preventDefault();
	}}
/>

<section class="card">
	{#if task}
		<PublishState {task} publish={() => start('publish')} />
		<div class="text"><MarkdownField label={m.task_text()} placeholder={m.task_text_placeholder()} bind:value={draft.text} oninput={() => draft.changed()} /></div>
		<TaskFiles task={id} files={draft.files} onchanged={(files) => draft.changeFiles(files)} />
		{#if task.course?.published}<p class="muted">{m.task_text_at_once()}</p>{/if}
		<p class="muted" role="status">{stored === 'saved' ? m.project_saved_account() : stored === 'saving' ? m.project_saving() : ''}</p>
		<label class="check"><input type="checkbox" bind:checked={draft.team} onchange={() => draft.save()} />{m.task_team()}</label>
		<div class="course">
			{#if task.course}
				{const { course } = $derived(task as TaskDetails & { course: TaskCourse })}
				<p><a href="#/tasks/{id}">{titleOf(course)}</a><br /><span class="muted">{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : m.task_no_due()}{course.showSolution ? `. ${m.solution_released()}` : ''}</span>{#if !course.published}<br />{m.task_unpublished()} <button type="button" class="link-button" onclick={() => start('publish', course.id)}>{m.publish_action()}</button>{/if}</p>
			{:else}<p class="muted">{m.task_no_course()}</p>{/if}
		</div>
		<button type="button" class={['button', !task.course && 'primary']} onclick={() => start('assign')}>{task.course ? m.task_make_more() : m.task_make()}</button>
	{/if}
	{#if problem || draft.problem}<p class="error-text" role="alert">{problem || draft.problem}</p>{/if}
</section>
{#if flow}<TaskFlow {...flow} task={id} ondone={(task) => (task === id ? void refresh() : void goto('#/tasks'))} onclose={() => (flow = null)} />{/if}

<style>
	section {
		display: flex;
		min-height: 200px;
		padding: 18px 22px;
		flex: 1;
		flex-direction: column;
		gap: 10px;
		overflow: auto;
	}
	.text {
		display: grid;
		flex: 1 0 auto;
	}
	.button {
		align-self: flex-start;
	}
	.course {
		overflow-wrap: anywhere;
	}
</style>
