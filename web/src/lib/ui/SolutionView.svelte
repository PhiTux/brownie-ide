<script lang="ts">
	import { m } from '../paraglide/messages';
	import Compare from './Compare.svelte';
	import Dialog from './Dialog.svelte';

	/** The solution of a task. mine: what the student has. */
	let { texts, mine, onclose }: { texts: Record<string, string>; mine: (path: string) => string; onclose: () => void } = $props();
	const paths = $derived(Object.keys(texts).filter((path) => /\.(java|py)$/.test(path)).sort());
	let chosen = $state('');
	const path = $derived(paths.includes(chosen) ? chosen : paths[0]);
</script>

<Dialog title={m.task_solution()} width="1100px" {onclose}>
	{#if path}
		<nav aria-label={m.history_file()}>
			{#each paths as p (p)}<button type="button" class={['button small', p === path ? 'chosen' : 'plain']} aria-pressed={p === path} onclick={() => (chosen = p)}>{p.replace(/\.java$/, '')}</button>{/each}
		</nav>
		<div class="code">
			{#key path}
				<Compare {path} left={mine(path)} right={texts[path]} leftTitle={m.task_mine()} rightTitle={m.task_solution()} />
			{/key}
		</div>
	{:else}<p>{m.solution_empty()}</p>{/if}
	{#snippet actions()}<button type="button" class="button" onclick={onclose}>{m.action_close()}</button>{/snippet}
</Dialog>

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chosen {
		border-color: var(--accent);
		color: var(--accent);
	}
	.code {
		display: flex;
		height: 56vh;
		flex-direction: column;
	}
</style>
