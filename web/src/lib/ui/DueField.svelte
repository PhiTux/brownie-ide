<script lang="ts" module>
	/** As the input for date and time wants it, in local time. */
	const local = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

	/** What is proposed. */
	export function inAWeek(): number {
		const date = new Date();
		date.setDate(date.getDate() + 7);
		return date.setHours(23, 59, 0, 0);
	}
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';

	/** Until when students work on a task; null: without an end, so that teachers may open what they write at any time. */
	let { due = $bindable() }: { due: number | null } = $props();
	// svelte-ignore state_referenced_locally
	let ends = $state(due !== null);
	// svelte-ignore state_referenced_locally
	let date = $state(local(due ?? inAWeek()));
	const update = () => (due = ends && date ? new Date(date).getTime() : null);
</script>

<label class="field">
	{m.task_edit_time()}
	<select class="input" bind:value={() => (ends ? 'end' : 'open'), (choice) => ((ends = choice === 'end'), update())}>
		<option value="end">{m.task_due_end()}</option>
		<option value="open">{m.task_due_open()}</option>
	</select>
</label>
{#if ends}
	<label class="field">{m.task_due()}<input class="input" type="datetime-local" required bind:value={() => date, (value) => ((date = value), update())} /></label>
{:else}
	<p class="muted">{m.task_due_open_text()}</p>
{/if}
