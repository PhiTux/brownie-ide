<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { titleOf, type Course, type TaskCourse } from '../account/teaching';
	import Dialog from './Dialog.svelte';

	/** current: to change it; otherwise one of the courses is chosen. */
	let { task, current, taken, onsaved, onclose }: { task: string; current?: TaskCourse; taken: string[]; onsaved: (course: string) => void; onclose: () => void } = $props();

	/** As the input for date and time wants it, in local time. */
	const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
	const inAWeek = () => {
		const date = new Date();
		date.setDate(date.getDate() + 7);
		return date.setHours(23, 59, 0, 0);
	};
	let courses = $state.raw<Course[] | null>(null);
	// svelte-ignore state_referenced_locally
	let data = $state({ course: current?.id ?? '', due: current ? (current.due ? local(current.due) : '') : local(inAWeek()), showSolution: current?.showSolution ?? false });
	let problem = $state('');
	// svelte-ignore state_referenced_locally
	if (!current) {
		api<Course[]>('GET', 'courses').then(
			(list) => {
				courses = list.filter((course) => course.mine && !course.archived && !taken.includes(course.id));
				data.course = courses[0]?.id ?? '';
			},
			(error) => (problem = explain(error))
		);
	}

	async function submit() {
		if (!data.course) return;
		try {
			await api('PUT', `tasks/${task}/courses/${data.course}`, { due: data.due ? new Date(data.due).getTime() : null, showSolution: data.showSolution });
			onsaved(data.course);
			onclose();
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<Dialog title={current ? titleOf(current) : m.task_assign()} {onclose} onsubmit={submit}>
	{#if !current && courses}
		{#if courses.length}
			<label class="field">{m.course_name()}<select class="input" bind:value={data.course}>{#each courses as course (course.id)}<option value={course.id}>{titleOf(course)}</option>{/each}</select></label>
		{:else}<p>{m.task_assign_none()}</p>{/if}
	{/if}
	<label class="field">{m.task_due()}<input class="input" type="datetime-local" bind:value={data.due} /></label>
	<p class="muted">{m.task_due_text()}</p>
	<label class="check"><input type="checkbox" bind:checked={data.showSolution} />{m.task_show_solution()}</label>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!data.course}>{current ? m.action_save() : m.task_assign()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
