<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { Folder } from '../account/projects';
	import { titleOf, type Course, type CourseTask, type TaskDetails } from '../account/teaching';
	import { account } from '../account/user.svelte';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';
	import { folderOptions } from './FolderDialog.svelte';

	/** course: the one to give it to, or if it is there already, whose time to change; otherwise one is chosen. */
	let { task, course, folder = null, onsaved, onclose }: { task: TaskDetails; course?: string; folder?: string | null; onsaved: (task: string) => void; onclose: () => void } = $props();

	/** As the input for date and time wants it, in local time. */
	const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	const inAWeek = () => {
		const date = new Date();
		date.setDate(date.getDate() + 7);
		return date.setHours(23, 59, 0, 0);
	};
	let courses = $state.raw<Course[] | null>(null);
	let folders = $state.raw<Folder[]>([]);
	// svelte-ignore state_referenced_locally
	const current = task.course?.id === course ? task.course : null;
	// svelte-ignore state_referenced_locally
	let data = $state({ course: course ?? '', due: current ? (current.due ? local(current.due) : '') : local(inAWeek()), folder: folder ?? '' });
	let problem = $state('');
	let busy = $state(false);
	// svelte-ignore state_referenced_locally
	if (!course) {
		api<Course[]>('GET', 'courses').then(
			(list) => {
				courses = list.filter((c) => c.mine && !c.archived && c.id !== task.course?.id);
				data.course = (courses.find((c) => c.id === account.course) ?? courses[0])?.id ?? '';
			},
			(error) => (problem = explain(error))
		);
	}
	$effect(() => {
		const { course } = data;
		if (!course || current) return;
		api<{ folders: Folder[]; tasks: CourseTask[] }>('GET', `courses/${course}/tasks`).then(
			(answer) => {
				if (course !== data.course) return;
				folders = answer.folders;
				if (!folders.some((f) => f.id === data.folder)) data.folder = '';
			},
			(error) => (problem = explain(error))
		);
	});

	async function submit() {
		if (!data.course || busy) return;
		busy = true;
		try {
			const due = data.due ? new Date(data.due).getTime() : null;
			if (current) {
				await api('PUT', `tasks/${task.id}/courses/${current.id}`, { due });
				onsaved(task.id);
			} else {
				const made = await api<{ task: string }>('POST', `tasks/${task.id}/courses`, { course: data.course, due, folder: data.folder || null });
				onsaved(made.task);
			}
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog title={current ? m.task_edit_time() : m.task_assign_title({ name: task.title })} {onclose} onsubmit={submit}>
	{#if !course && courses}
		{#if courses.length}
			<Combobox label={m.course_name()} options={courses.map((c) => ({ value: c.id, text: titleOf(c) }))} bind:value={data.course} />
		{:else}<p>{m.task_assign_none()}</p>{/if}
	{/if}
	{#if folders.length}
		<Combobox label={m.folder_target()} options={folderOptions(folders)} bind:value={data.folder} />
	{/if}
	<label class="field">{m.task_due()}<input class="input" type="datetime-local" bind:value={data.due} /></label>
	<p class="muted">{m.task_due_text()}</p>
	{#if !current}
		{#if task.course}<p>{m.task_assign_copy({ course: titleOf(task.course) })}</p>{/if}
		<p class="muted">{m.task_assign_text()}</p>
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!data.course || busy}>{current ? m.action_save() : m.task_assign()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
