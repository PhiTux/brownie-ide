<script lang="ts">
	import { goto } from '$app/navigation';
	import { onDestroy } from 'svelte';
	import type { Doc } from 'yjs';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { titleOf, type TaskCourse, type TaskDetails } from '../account/teaching';
	import { momentOf } from './dates';
	import MarkdownField from './MarkdownField.svelte';
	import PublishState from './PublishState.svelte';
	import TaskFlow from './TaskFlow.svelte';

	/** What makes a project of a teacher a task. before: saves the project; doc: what is in it. */
	let { task: id, before, doc }: { task: string; before: () => Promise<unknown>; doc: Doc } = $props();
	let task = $state.raw<TaskDetails | null>(null);
	let text = $state('');
	let team = $state(false);
	let stored = $state<'saved' | 'saving' | 'failed'>('saved');
	let problem = $state('');
	let flow = $state.raw<{ mode: 'assign' | 'publish'; course?: string } | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function refresh() {
		try {
			const first = !task;
			task = await api<TaskDetails>('GET', `tasks/${id}`);
			// What is being typed is newer.
			if (first) ({ text, team } = task);
		} catch (error) {
			problem = explain(error);
		}
	}
	void refresh();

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

	async function save() {
		clearTimeout(timer);
		timer = undefined;
		const sent = { text, team };
		try {
			await api('PATCH', `tasks/${id}`, sent);
			problem = '';
			if (!timer) stored = 'saved';
		} catch (error) {
			stored = 'failed';
			problem = explain(error);
		}
	}
	function changed() {
		stored = 'saving';
		clearTimeout(timer);
		timer = setTimeout(save, 800);
	}
	onDestroy(() => {
		if (timer) void save();
	});

	async function start(mode: 'assign' | 'publish', course?: string) {
		problem = '';
		try {
			if (timer) await save();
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
		<div class="text"><MarkdownField label={m.task_text()} placeholder={m.task_text_placeholder()} bind:value={text} oninput={changed} /></div>
		<p class="muted" role="status">{stored === 'saved' ? m.project_saved_account() : stored === 'saving' ? m.project_saving() : ''}</p>
		<label class="check"><input type="checkbox" bind:checked={team} onchange={save} />{m.task_team()}</label>
		<div class="course">
			{#if task.course}
				{const { course } = $derived(task as TaskDetails & { course: TaskCourse })}
				<p><a href="#/tasks/{id}">{titleOf(course)}</a><br /><span class="muted">{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : m.task_no_due()}{course.showSolution ? `. ${m.solution_released()}` : ''}</span>{#if !course.published}<br />{m.task_unpublished()} <button type="button" class="link-button" onclick={() => start('publish', course.id)}>{m.publish_action()}</button>{/if}</p>
			{:else}<p class="muted">{m.task_no_course()}</p>{/if}
		</div>
		<button type="button" class={['button', !task.course && 'primary']} onclick={() => start('assign')}>{task.course ? m.task_make_more() : m.task_make()}</button>
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
</section>
{#if flow}<TaskFlow {...flow} task={id} ondone={(task) => (task === id ? void refresh() : void goto(`#/tasks/${task}`))} onclose={() => (flow = null)} />{/if}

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
