<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { titleOf, type Course, type TaskDetails } from '../account/teaching';
	import { account } from '../account/user.svelte';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';

	/** Asks for the course that gets a task. */
	let { task, onassign, onclose }: { task: TaskDetails; onassign: (course: string) => Promise<void>; onclose: () => void } = $props();

	let courses = $state.raw<Course[] | null>(null);
	let chosen = $state('');
	let problem = $state('');
	let busy = $state(false);
	api<Course[]>('GET', 'courses').then(
		(list) => {
			courses = list.filter((c) => c.mine && !c.archived && c.id !== task.course?.id);
			chosen = (courses.find((c) => c.id === account.course) ?? courses[0])?.id ?? '';
		},
		(error) => (problem = explain(error))
	);

	async function submit() {
		if (!chosen || busy) return;
		busy = true;
		try {
			await onassign(chosen);
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog title={m.task_assign_title({ name: task.title })} {onclose} onsubmit={submit}>
	{#if courses}
		{#if courses.length}
			<Combobox label={m.course_name()} options={courses.map((c) => ({ value: c.id, text: titleOf(c) }))} bind:value={chosen} />
		{:else}<p>{m.task_assign_none()}</p>{/if}
	{/if}
	<p class="muted">{task.course ? m.task_copy_present() : m.task_from_project()}</p>
	<p class="muted">{m.task_assign_text()}</p>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!chosen || busy}>{m.task_assign()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
