<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import { api, explain } from '#lib/account/api.js';
	import { createTask, type TaskEntry } from '#lib/account/teaching.js';
	import { momentOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import TaskDialog from '#lib/ui/TaskDialog.svelte';

	let tasks = $state.raw<TaskEntry[] | null>(null);
	let problem = $state('');
	let creating = $state(false);
	let search = $state('');
	api<TaskEntry[]>('GET', 'tasks').then(
		(list) => (tasks = list),
		(error) => (problem = explain(error))
	);
	const shown = $derived((tasks ?? []).filter((t) => `${t.title} ${t.courses.map((c) => c.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase())));
</script>

<svelte:head><title>{m.nav_tasks()} – BROWNIE</title></svelte:head>
<Header />
<main class="page-main">
	<div class="page-head">
		<h1>{m.nav_tasks()}</h1>
		<div class="actions">
			<input class="input" type="search" placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
			<button type="button" class="button primary" onclick={() => (creating = true)}>{m.task_new()}</button>
		</div>
	</div>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if tasks && !tasks.length}<p>{m.tasks_none_teacher()}</p>{/if}
	{#if shown.length}
		<div class="table">
			<table>
				<thead><tr><th scope="col">{m.task_name()}</th><th scope="col">{m.nav_courses()}</th></tr></thead>
				<tbody>
					{#each shown as task (task.id)}
						<tr>
							<th scope="row"><a href="#/tasks/{task.id}">{task.title}</a>{#if task.team}<br /><span class="muted">{m.task_kind_team()}</span>{/if}{#if !task.published}<br /><span class="muted">{m.task_unpublished()}</span>{/if}</th>
							<td>
								{#each task.courses as course (course.id)}
									<div><a href="#/tasks/{task.id}?course={course.id}">{course.name}</a> <span class="muted">{course.due ? m.task_until({ time: momentOf(course.due) }) : m.task_no_due()}</span></div>
								{:else}<span class="muted">{m.task_no_course()}</span>{/each}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</main>
{#if creating}<TaskDialog title={m.task_new()} current={{ title: '', text: '', team: false }} action={m.project_create()} withSource ondone={async (title, text, team, from) => void (await goto(`#/tasks/${await createTask(title, text, team, from)}`))} onclose={() => (creating = false)} />{/if}

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.muted {
		font-weight: 400;
	}
</style>
