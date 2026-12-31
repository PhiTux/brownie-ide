<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { api, explain } from '#lib/account/api.js';
	import { openCopy, titleOf, type TaskDetails } from '#lib/account/teaching.js';
	import { account } from '#lib/account/user.svelte.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import CopyTable from '#lib/ui/CopyTable.svelte';
	import DeleteTaskDialog from '#lib/ui/DeleteTaskDialog.svelte';
	import { momentOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import KeepDialog from '#lib/ui/KeepDialog.svelte';
	import NoDrop from '#lib/ui/NoDrop.svelte';
	import PublishState from '#lib/ui/PublishState.svelte';
	import TaskFlow from '#lib/ui/TaskFlow.svelte';
	import TaskText from '#lib/ui/TaskText.svelte';

	const id = $derived(page.params.id!);
	let loaded = $state.raw<TaskDetails | null>(null);
	/** Not the one from before, while the next is loading. */
	const task = $derived(loaded?.id === id ? loaded : null);
	let problem = $state('');
	let dialog = $state<'publish' | 'publish-here' | 'assign' | 'time' | 'release' | 'withdraw' | 'remove' | 'keep' | null>(null);
	const close = () => (dialog = null);
	const course = $derived(task?.course);

	async function refresh() {
		try {
			loaded = await api<TaskDetails>('GET', `tasks/${id}`);
		} catch (error) {
			problem = explain(error);
		}
	}
	$effect(() => {
		void refresh();
		// For the list of the course. Not worth a message.
		api('PUT', `tasks/${id}/opened`).catch(() => {});
	});
	async function workAlong() {
		problem = '';
		try {
			await openCopy(id);
		} catch (error) {
			problem = explain(error);
		}
	}
	async function remove() {
		problem = '';
		try {
			await api('DELETE', `tasks/${id}/courses/${course!.id}`);
			await goto('#/tasks');
		} catch (error) {
			problem = explain(error);
		}
	}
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

<svelte:head><title>{task?.title ?? m.nav_tasks()} – Brownie</title></svelte:head>
<Header />
<NoDrop />
<main class="page-main">
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if task}
		<div class="page-head">
			<div>
				<p><a href="#/tasks" onclick={() => course && account.chooseCourse(course.id)}>{course ? m.tasks_of({ course: titleOf(course) }) : m.nav_tasks()}</a></p>
				<h1>{task.title}</h1>
				{#if task.team}<p class="muted">{m.task_kind_team()}</p>{/if}
			</div>
			<div class="actions">
				{#if course?.published}<button type="button" class="button" title={m.task_own_title()} onclick={workAlong}>{task.begun ? m.task_own_continue() : m.task_own_begin()}</button>{/if}
				<a class="button" href="#/s/{task.project}">{m.task_open_project()}</a>
				{#if task.solution}<a class="button" href="#/s/{task.solution}">{m.solution_open()}</a>{/if}
				<button type="button" class={['button', !course && 'primary']} onclick={() => (dialog = 'assign')}>{course ? m.task_make_more() : m.task_make()}</button>
				{#if course}<button type="button" class="button" onclick={() => (dialog = 'keep')}>{m.task_keep()}</button>{/if}
			</div>
		</div>
		{#key id}<div class="panel"><TaskText task={id} title={task.title} text={task.text} files={task.files} limit="320px" onsaved={refresh} />{#if course?.published}<p class="muted at-once">{m.task_text_at_once()}</p>{/if}</div>{/key}

		<PublishState {task} publish={() => (dialog = 'publish')} />

		<section>
			{#if course}
				<div class="page-head">
					<p>
						{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : course.published ? m.task_no_due() : m.publish_asks_due()}{course.showSolution ? `. ${m.solution_released()}` : task.solution ? `. ${m.solution_locked()}` : ''}
					</p>
					<div class="actions">
						{#if course.showSolution}<button type="button" class="link-button" onclick={() => run(() => api('PUT', `tasks/${id}/courses/${course.id}`, { showSolution: false }))}>{m.solution_hide()}</button>
						{:else if task.solution}<button type="button" class="link-button" onclick={() => (dialog = 'release')}>{m.solution_release()}</button>{/if}
						{#if course.published}
							<button type="button" class="link-button" onclick={() => (dialog = 'time')}>{m.task_change_time()}</button>
							<button type="button" class="link-button" onclick={() => (dialog = 'withdraw')}>{m.publish_withdraw()}</button>
						{/if}
						<button type="button" class="link-button danger" onclick={() => (dialog = 'remove')}>{m.task_unassign()}</button>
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
	<TaskFlow mode="assign" task={id} ondone={(made) => (made === id ? void refresh() : void goto('#/tasks'))} onclose={close} />
{:else if task && course && (dialog === 'time' || dialog === 'release' || dialog === 'publish-here')}
	<TaskFlow mode={dialog === 'publish-here' ? 'publish' : dialog} task={id} course={course.id} ondone={refresh} onclose={close} />
{:else if task && dialog === 'keep'}
	<KeepDialog task={id} name={task.title} onclose={close} />
{:else if task && course && dialog === 'withdraw'}
	<ConfirmDialog title={m.publish_withdraw()} text={m.publish_withdraw_text({ name: task.title })} action={m.publish_withdraw()} onconfirm={() => run(() => api('PUT', `tasks/${id}/courses/${course!.id}`, { published: false }))} onclose={close} />
{:else if task && course && dialog === 'remove'}
	<DeleteTaskDialog name={task.title} origin={task.origin} published={course.published} onconfirm={remove} onclose={close} />
{/if}

<style>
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
	.at-once {
		margin-top: 12px;
		font-size: 15px;
	}
	.actions.panel {
		align-items: center;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 14px;
	}
</style>
