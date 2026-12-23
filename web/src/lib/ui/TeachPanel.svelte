<script lang="ts">
	import { onDestroy } from 'svelte';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { titleOf, type TaskDetails } from '../account/teaching';
	import { momentOf } from './dates';
	import TaskFlow from './TaskFlow.svelte';

	/** What makes a project of a teacher a task. before: saves the project. */
	let { task: id, before }: { task: string; before: () => Promise<unknown> } = $props();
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
		<label class="field">
			{m.task_text()}
			<textarea class="input" maxlength="20000" placeholder={m.task_text_placeholder()} bind:value={text} oninput={changed}></textarea>
		</label>
		<p class="muted" role="status">{stored === 'saved' ? m.project_saved_account() : stored === 'saving' ? m.project_saving() : ''}</p>
		<label class="check"><input type="checkbox" bind:checked={team} onchange={save} />{m.task_team()}</label>
		<div class="courses">
			{#each task.courses as course (course.id)}
				<p><a href="#/tasks/{id}?course={course.id}">{titleOf(course)}</a><br /><span class="muted">{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : m.task_no_due()}{course.showSolution ? `. ${m.solution_released()}` : ''}</span>{#if !course.published}<br />{m.task_unpublished()} <button type="button" class="link-button" onclick={() => start('publish', course.id)}>{m.publish_action()}</button>{/if}</p>
			{:else}<p class="muted">{m.task_no_course()}</p>{/each}
		</div>
		<button type="button" class={['button', !task.courses.length && 'primary']} onclick={() => start('assign')}>{task.courses.length ? m.task_make_more() : m.task_make()}</button>
		{#if task.published && task.courses.some((course) => course.published)}
			<button type="button" class="button" onclick={() => start('publish')}>{m.publish_changes()}</button>
			<p class="muted">{m.publish_when({ time: momentOf(task.published.time) })} {m.publish_code_only()}</p>
		{/if}
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
</section>
{#if flow}<TaskFlow {...flow} task={id} ondone={refresh} onclose={() => (flow = null)} />{/if}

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
	.field {
		flex: 1 0 auto;
	}
	textarea {
		min-height: 160px;
		padding: 10px 12px;
		font: inherit;
		line-height: 1.5;
		flex: 1;
		resize: none;
	}
	.button {
		align-self: flex-start;
	}
	.courses {
		display: flex;
		flex-direction: column;
		gap: 8px;
		overflow-wrap: anywhere;
	}
</style>
