<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { TaskDetails } from '../account/teaching';
	import { account } from '../account/user.svelte';
	import AssignDialog from './AssignDialog.svelte';
	import Dialog from './Dialog.svelte';
	import { inAWeek } from './DueField.svelte';
	import PublishDialog from './PublishDialog.svelte';
	import TimeDialog from './TimeDialog.svelte';

	interface Props {
		task: string;
		/** assign: gives it to a course, as a draft; time: changes until when; release: shows the solution to a course; publish: shows the task to a course and asks until when, or without a course shows what has changed. */
		mode: 'assign' | 'time' | 'release' | 'publish';
		course?: string;
		/** Of the course, for a new task. */
		folder?: string | null;
		/** task: another one, if the course has got a copy. */
		ondone: (task: string) => void;
		onclose: () => void;
	}
	let { task, mode, course, folder = null, ondone, onclose }: Props = $props();
	let details = $state.raw<TaskDetails | null>(null);
	let dialog = $state<'assign' | 'time' | 'publish' | null>(null);
	let problem = $state('');
	/** Nothing can be asked again after these. */
	const orProblem = (what: Promise<void>) => what.catch((error) => void ((dialog = null), (problem = explain(error))));
	/** Until when, as it is proposed. To publish without an end is always a choice. */
	const due = $derived(details?.course?.due ?? (mode === 'publish' ? inAWeek() : null));

	function done(id = task) {
		ondone(id);
		onclose();
	}
	async function change(what: object) {
		await api('PUT', `tasks/${task}/courses/${course}`, what);
		done();
	}
	async function assign(to: string) {
		const made = await api<{ task: string }>('POST', `tasks/${task}/courses`, { course: to, folder });
		if (!course) account.chooseCourse(to, null); // the overview shows it then
		done(made.task);
	}
	/** What follows once students can get the present state. */
	function published(due?: number | null) {
		if (mode === 'release') void orProblem(change({ showSolution: true }));
		else if (course) void orProblem(change({ published: true, due }));
		else done();
	}
	// svelte-ignore state_referenced_locally
	api<TaskDetails>('GET', `tasks/${task}`).then(
		(answer) => {
			details = answer;
			const { published: last } = answer;
			if (mode === 'assign') {
				if (course) void orProblem(assign(course));
				else dialog = 'assign';
			} else if (mode === 'time') dialog = 'time';
			// Without a course, it is about what has changed.
			else if (!last || (mode === 'release' ? !last.solution : !course || answer.changes.length)) dialog = 'publish';
			else if (mode === 'release') published();
			else dialog = 'time';
		},
		(error) => (problem = explain(error))
	);
</script>

{#if problem}
	<Dialog title={m.task_title()} {onclose}>
		<p class="error-text" role="alert">{problem}</p>
		{#snippet actions()}<button type="button" class="button" onclick={onclose}>{m.action_close()}</button>{/snippet}
	</Dialog>
{:else if details && dialog === 'publish'}
	<PublishDialog task={details} quick={!details.published} due={mode === 'publish' && course ? due : undefined} onpublished={published} {onclose} />
{:else if details && dialog === 'assign'}
	<AssignDialog task={details} onassign={assign} {onclose} />
{:else if details && dialog === 'time'}
	{const publishing = $derived(mode === 'publish')}
	<TimeDialog title={publishing ? m.publish_title() : m.task_change_time()} action={publishing ? m.publish_action() : m.action_save()} {due} onsave={(due) => change(publishing ? { published: true, due } : { due })} {onclose} />
{/if}
