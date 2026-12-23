<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { TaskDetails } from '../account/teaching';
	import { momentOf } from './dates';

	/** Whether the course sees what the teacher has now. Only for what is published. */
	let { task, publish }: { task: TaskDetails; publish: () => void } = $props();
	const names = { template: m.publish_part_template, solution: m.publish_part_solution, tests: m.publish_part_tests };
</script>

{#if task.published && task.course?.published}
	{const time = $derived(momentOf(task.published.time))}
	{#if task.changes.length}
		<section>
			<h2>{m.publish_pending_title()}</h2>
			<p>{m.publish_pending({ time, parts: task.changes.map((part) => names[part]()).join(', ') })}</p>
			<button type="button" class="button primary" onclick={publish}>{m.publish_changes()}</button>
		</section>
	{:else}
		<p class="muted">
			{m.publish_when({ time })}
			{m.publish_same()}
			{#if task.published.tests.length}<button type="button" class="link-button" onclick={publish}>{m.publish_visibility()}</button>{/if}
		</p>
	{/if}
{/if}

<style>
	section {
		display: flex;
		padding: 14px 18px 16px;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		border: 1px solid var(--accent);
		border-radius: 16px;
		background: var(--surface);
	}
	h2 {
		font-size: 17px;
	}
	p {
		margin: 0;
	}
</style>
