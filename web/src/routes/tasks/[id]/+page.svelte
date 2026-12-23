<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { api, explain } from '#lib/account/api.js';
	import { titleOf, type TaskDetails } from '#lib/account/teaching.js';
	import AssignDialog from '#lib/ui/AssignDialog.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import CopyTable from '#lib/ui/CopyTable.svelte';
	import { momentOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import PublishDialog from '#lib/ui/PublishDialog.svelte';
	import TaskDialog from '#lib/ui/TaskDialog.svelte';

	const id = $derived(page.params.id!);
	let task = $state.raw<TaskDetails | null>(null);
	let problem = $state('');
	let dialog = $state<'edit' | 'delete' | 'publish' | 'assign' | 'time' | null>(null);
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
				<p><a href="#/tasks">{m.nav_tasks()}</a></p>
				<h1>{task.title}</h1>
				{#if task.team}<p class="muted">{m.task_kind_team()}</p>{/if}
			</div>
			<div class="actions">
				<button type="button" class="button" onclick={() => (dialog = 'edit')}>{m.task_edit()}</button>
				<button type="button" class="button" onclick={() => (dialog = 'delete')}>{m.action_delete()}</button>
			</div>
		</div>
		{#if task.text}<p class="text">{task.text}</p>{/if}

		<section class="panel">
			<div class="actions">
				<a class="button" href="#/s/{task.template}">{m.task_open_template()}</a>
				<a class="button" href="#/s/{task.solution}">{m.task_open_solution()}</a>
				<button type="button" class={['button', (!task.published || task.changed > task.published.time) && 'primary']} onclick={() => (dialog = 'publish')}>{task.published ? m.publish_changes() : m.publish_action()}</button>
			</div>
			<p class="muted">
				{#if !task.published}{m.publish_not_yet()}{:else}{m.publish_when({ time: momentOf(task.published.time) })} {task.changed > task.published.time ? m.publish_changed() : ''}{/if}
			</p>
		</section>

		<section>
			<div class="page-head">
				<div class="actions courses" role="group" aria-label={m.nav_courses()}>
					{#each task.courses as c (c.id)}<button type="button" class={['button', c === course ? 'chosen' : 'plain']} aria-pressed={c === course} onclick={() => (chosen = c.id)}>{titleOf(c)}</button>{/each}
				</div>
				<button type="button" class="button" onclick={() => (dialog = 'assign')}>{m.task_assign()}</button>
			</div>
			{#if course}
				<div class="page-head">
					<p>
						{course.due ? (course.due > Date.now() ? m.task_until({ time: momentOf(course.due) }) : m.task_over({ time: momentOf(course.due) })) : m.task_no_due()}{course.showSolution ? `. ${m.task_solution_shown()}` : ''}
					</p>
					<div class="actions">
						<button type="button" class="link-button" onclick={() => (dialog = 'time')}>{m.task_edit_time()}</button>
						<button type="button" class="link-button" onclick={() => run(() => api('DELETE', `tasks/${id}/courses/${course.id}`))}>{m.task_unassign()}</button>
					</div>
				</div>
				{#key course}<CopyTable {task} {course} />{/key}
			{:else}<p>{m.task_no_course()}</p>{/if}
		</section>
	{/if}
</main>

{#if task && dialog === 'edit'}
	<TaskDialog title={m.task_edit()} current={task} action={m.action_save()} ondone={async (title, text, team) => void (await api('PATCH', `tasks/${id}`, { title, text, team }), await refresh())} onclose={close} />
{:else if task && dialog === 'delete'}
	<ConfirmDialog
		title={m.task_delete()}
		text={m.task_delete_text({ name: task.title })}
		onconfirm={async () => {
			try {
				await api('DELETE', `tasks/${id}`);
				await goto('#/tasks');
			} catch (error) {
				problem = explain(error);
			}
		}}
		onclose={close}
	/>
{:else if task && dialog === 'publish'}
	<PublishDialog {task} onpublished={refresh} onclose={close} />
{:else if task && dialog === 'assign'}
	<AssignDialog task={id} taken={task.courses.map((c) => c.id)} onsaved={(course) => ((chosen = course), void refresh())} onclose={close} />
{:else if task && course && dialog === 'time'}
	<AssignDialog task={id} current={course} taken={[]} onsaved={refresh} onclose={close} />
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
