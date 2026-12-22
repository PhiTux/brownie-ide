<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { TestResult } from '../tests';

	/** One small square per test, green if it passed. */
	let { results }: { results: TestResult[] } = $props();
	const passed = $derived(results.filter((result) => result.status === 'passed').length);
</script>

<span class="squares">
	<span aria-hidden="true">{#each results as result (result.id)}<i class={result.status}></i>{/each}</span>
	{m.tests_count({ passed, all: results.length })}
</span>

<style>
	.squares {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		white-space: nowrap;
	}
	span span {
		display: inline-flex;
		max-width: 160px;
		flex-wrap: wrap;
		gap: 3px;
	}
	i {
		width: 13px;
		height: 13px;
		border: 2px solid var(--strong);
		border-radius: 4px;
	}
	.passed {
		border-color: var(--ok);
		background: var(--ok);
	}
</style>
