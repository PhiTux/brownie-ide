<script lang="ts">
	import { EditorView } from '@codemirror/view';
	import { m } from '../paraglide/messages';
	import { readOnly } from './codemirror';
	import Compare from './Compare.svelte';
	import Dialog from './Dialog.svelte';

	/** The solution of a task. mine: what the student has, to compare. */
	let { texts, mine, onclose }: { texts: Record<string, string>; mine?: (path: string) => string; onclose: () => void } = $props();
	const paths = $derived(Object.keys(texts).filter((path) => path.endsWith('.java')).sort());
	let chosen = $state('');
	const path = $derived(paths.includes(chosen) ? chosen : paths[0]);

	const show = (path: string) => (parent: HTMLElement) => {
		const view = new EditorView({ parent, doc: texts[path], extensions: readOnly(m.task_solution()) });
		return () => view.destroy();
	};
</script>

<Dialog title={m.task_solution()} width={mine ? '1100px' : '800px'} {onclose}>
	{#if path}
		<nav aria-label={m.history_file()}>
			{#each paths as p (p)}<button type="button" class={['button small', p === path ? 'chosen' : 'plain']} aria-pressed={p === path} onclick={() => (chosen = p)}>{p.replace(/\.java$/, '')}</button>{/each}
		</nav>
		<div class="code">
			{#key path}
				{#if mine}<Compare left={mine(path)} right={texts[path]} leftTitle={m.task_mine()} rightTitle={m.task_solution()} />
				{:else}<div class="single" {@attach show(path)}></div>{/if}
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
	.single {
		min-height: 0;
		flex: 1;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
</style>
