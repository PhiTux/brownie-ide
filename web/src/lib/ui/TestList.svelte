<script lang="ts">
	import { hintOf } from '../tests';
	import { m } from '../paraglide/messages';
	import type { Workspace } from '../workspace.svelte';

	let { workspace, hidden = 0 }: { workspace: Workspace; hidden?: number } = $props();
	const rows = $derived(workspace.tests.map((test) => ({ test, result: workspace.testResults.find((r) => r.id === test.id) })));
	/** Whoever writes the tests also gets to see the values. */
	const details = $derived(!workspace.options.assigned);
</script>

<div class="tests" aria-live="polite">
	{#if workspace.testing}<p class="muted">{m.tests_running()}</p>{:else if !workspace.testResults.length}<p class="muted">{m.tests_none_yet()}</p>{/if}
	{#if rows.length}
		<ul>
			{#each rows as { test, result } (test.id)}
				<li>
					<span class={['status', result?.status]}>{result?.status === 'passed' ? m.test_passed() : result?.status === 'skipped' ? m.test_skipped() : m.test_open()}</span>
					<span>{test.name}</span>
					{#if result?.status === 'failed'}
						{const hint = $derived(details ? result.message : hintOf(result))}
						{#if hint}<span class="hint">{details || !result.assertion ? hint : m.test_hint({ hint })}</span>{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if hidden}<p class="muted">{m.tests_hidden({ count: hidden })}</p>{/if}
</div>

<style>
	.tests {
		min-height: 0;
		flex: 1;
		overflow: auto;
		padding: 10px 24px 14px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 14px;
		padding: 7px 0;
		border-bottom: 1px solid var(--line);
	}
	.status {
		min-width: 92px;
		color: var(--muted);
		font-weight: 600;
	}
	.passed {
		color: var(--ok);
	}
	.hint {
		flex-basis: 100%;
		padding-left: 106px;
		color: var(--muted);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
</style>
