<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { api, explain } from '#lib/account/api.js';
	import { titleOf, type TaskDetails } from '#lib/account/teaching.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import CopyTable from '#lib/ui/CopyTable.svelte';
	import { momentOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import TaskFlow from '#lib/ui/TaskFlow.svelte';

	const id = $derived(page.params.id!);
	let task = $state.raw<TaskDetails | null>(null);
	let problem = $state('');
	let dialog = $state<'publish' | 'publish-here' | 'assign' | 'time' | 'release' | 'remove' | null>(null);
	const close = () => (dialog = null);
	// svelte-ignore state_referenced_locally
	let chosen = $state(new URLSearchParams(page.url.hash.split('?')[1]).get('course') ?? '');
	const course = $derived(task?.courses.find((c) => c.id === chosen) ?? task?.courses[0]);

	async function refresh() {
		try {
			task = await api<TaskDetails>('GET', `tasks/${id}`);
		} catch (error) {
			problem = explain(error);
		}
	}
	$effect(() => {
		void id;
		void refresh();
	});
	async function run(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
			await refresh();
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<svelte:head><title>{task?.title ?? m.nav_tasks()} – BROWNIE</title></svelte:head>
<Header />
<main class="page-main">
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if task}
		<div class="page-head">
			<div>
				<p><a href={course ? `#/tasks?course=${course.id}` : '#/tasks'}>{course ? m.tasks_of({ course: course.name }) : m.nav_tasks()}</a></p>
				<h1>{task.title}</h1>
				{#if task.team}<p class="muted">{m.task_kind_team()}</p>{/if}
			</div>
			<div class="actions">
				<a class="button" href="#/s/{task.project}">{m.task_open_project()}</a>
				{#if task.solution}<a class="button" href="#/s/{task.solution}">{m.solution_open()}</a>{/if}
			</div>
		</div>
		{#if task.text}<p class="text">{task.text}</p>{/if}

		{#if task.published && task.courses.some((c) => c.published)}
			<section class="panel">
				<div class="actions">
					<button type="button" class={['button', task.changed > task.published.time && 'primary']} onclick={() => (dialog = 'publish')}>{m.publish_changes()}</button>
				</div>
				<p class="muted">{m.publish_when({ time: momentOf(task.published.time) })} {task.changed > task.published.time ? m.publish_changed() : ''}</p>
			</section>
		{/if}

		<section>
			<div class="page-head">
				<div class="actions courses" role="group" aria-label={m.nav_courses()}>
					{#each task.courses as c (c.id)}<button type="button" class={['button', c === course ? 'chosen' : 'plain']} aria-pressed={c === course} onclick={() => (chosen = c.id)}>{titleOf(c)}</button>{/each}
				</div>
				<button type="button" class="button" onclick={() => (dialog = 'assign')}>{task.courses.length ? m.task_make_more() : m.task_make()}</button>
			</div>
			{#if course}
				<div class="page-head">
					<p>
						{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : m.task_no_due()}{course.showSolution ? `. ${m.solution_released()}` : task.solution ? `. ${m.solution_locked()}` : ''}
					</p>
					<div class="actions">
						{#if course.showSolution}<button type="button" class="link-button" onclick={() => run(() => api('PUT', `tasks/${id}/courses/${course.id}`, { showSolution: false }))}>{m.solution_hide()}</button>
						{:else if task.solution}<button type="button" class="link-button" onclick={() => (dialog = 'release')}>{m.solution_release()}</button>{/if}
						<button type="button" class="link-button" onclick={() => (dialog = 'time')}>{m.task_edit_time()}</button>
						<button type="button" class="link-button" onclick={() => (dialog = 'remove')}>{m.task_unassign()}</button>
					</div>
				</div>
				{#if !course.published}
					<div class="panel actions">
						<p>{m.publish_not_yet()}</p>
						<button type="button" class="button primary" onclick={() => (dialog = 'publish-here')}>{m.publish_action()}</button>
					</div>
				{/if}
				{#key course}<CopyTable {task} {course} />{/key}
			{:else}<p>{m.task_no_course()}</p>{/if}
		</section>
	{/if}
</main>

{#if task && dialog === 'publish'}
	<TaskFlow mode="publish" task={id} ondone={refresh} onclose={close} />
{:else if task && dialog === 'assign'}
	<TaskFlow mode="assign" task={id} ondone={(course) => (course && (chosen = course), void refresh())} onclose={close} />
{:else if task && course && (dialog === 'time' || dialog === 'release' || dialog === 'publish-here')}
	<TaskFlow mode={dialog === 'time' ? 'assign' : dialog === 'release' ? 'release' : 'publish'} task={id} course={course.id} ondone={refresh} onclose={close} />
{:else if task && course && dialog === 'remove'}
	<ConfirmDialog title={m.task_unassign()} text={m.task_unassign_text({ name: task.title })} action={m.task_unassign()} onconfirm={() => run(() => api('DELETE', `tasks/${id}/courses/${course!.id}`))} onclose={close} />
{/if}

<style>
	.text {
		max-width: 75ch;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.panel {
		padding: 18px 20px;
		border-radius: 20px;
		background: var(--surface);
	}
	.actions.panel {
		align-items: center;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 14px;
	}
	.chosen {
		border-color: var(--accent);
		color: var(--accent);
	}
</style>
