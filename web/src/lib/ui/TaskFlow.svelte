<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { TaskDetails } from '../account/teaching';
	import AssignDialog from './AssignDialog.svelte';
	import Dialog from './Dialog.svelte';
	import PublishDialog from './PublishDialog.svelte';

	interface Props {
		task: string;
		/** assign: gives it to a course, or changes until when; release: shows the solution to a course; publish: shows the task to a course, or without one what has changed. */
		mode: 'assign' | 'release' | 'publish';
		course?: string;
		/** Of the course, for a new task. */
		folder?: string | null;
		/** task: another one, if the course has got a copy. */
		ondone: (task: string) => void;
		onclose: () => void;
	}
	let { task, mode, course, folder, ondone, onclose }: Props = $props();
	let details = $state.raw<TaskDetails | null>(null);
	let publishing = $state(false);
	let problem = $state('');
	async function change(what: object) {
		try {
			await api('PUT', `tasks/${task}/courses/${course}`, what);
			ondone(task);
			onclose();
		} catch (error) {
			problem = explain(error);
		}
	}
	/** What follows once students can get the present state. */
	function published() {
		if (mode === 'release') return void change({ showSolution: true });
		if (course) return void change({ published: true });
		ondone(task);
		onclose();
	}
	// svelte-ignore state_referenced_locally
	api<TaskDetails>('GET', `tasks/${task}`).then(
		(answer) => {
			details = answer;
			if (mode === 'assign') return;
			const { published: last } = answer;
			// Without a course, it is about what has changed.
			if (!last || (mode === 'release' ? !last.solution : !course || answer.changes.length)) publishing = true;
			else published();
		},
		(error) => (problem = explain(error))
	);
</script>

{#if problem}
	<Dialog title={m.task_title()} {onclose}>
		<p class="error-text" role="alert">{problem}</p>
		{#snippet actions()}<button type="button" class="button" onclick={onclose}>{m.action_close()}</button>{/snippet}
	</Dialog>
{:else if details && publishing}
	<PublishDialog task={details} quick={!details.published} onpublished={published} {onclose} />
{:else if details && mode === 'assign'}
	<AssignDialog task={details} {course} {folder} onsaved={(made) => (ondone(made), onclose())} {onclose} />
{/if}
