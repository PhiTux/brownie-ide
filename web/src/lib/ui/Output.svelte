<script lang="ts">
	import { m } from '../paraglide/messages';
	import TestList from './TestList.svelte';
	import type { Workspace } from '../workspace.svelte';

	let { workspace, hiddenTests = 0 }: { workspace: Workspace; hiddenTests?: number } = $props();
	let tab = $state<'output' | 'tests'>('output');
	const passed = $derived(workspace.testResults.filter((result) => result.status === 'passed').length);
	// Whoever starts something wants to see what comes of it.
	$effect(() => {
		if (workspace.testing) tab = 'tests';
		else if (workspace.running) tab = 'output';
	});
	let line = $state('');
	let list = $state<HTMLElement>();
	let atEnd = true;

	// Follows new text, unless the user has scrolled up.
	$effect(() => {
		void workspace.output;
		void tab;
		if (atEnd && list) list.scrollTop = list.scrollHeight;
	});
</script>

<section class="card" aria-labelledby="output-title">
	<header>
		<h2 id="output-title" class={{ hidden: workspace.hasTests }}>{m.output_title()}</h2>
		{#if workspace.hasTests}
			<nav aria-label={m.output_tabs()}>
				<button type="button" aria-current={tab === 'output' ? 'true' : undefined} onclick={() => (tab = 'output')}>{m.output_title()}</button>
				<button type="button" aria-current={tab === 'tests' ? 'true' : undefined} onclick={() => (tab = 'tests')}
					>{workspace.testResults.length ? m.tests_tab({ passed, all: workspace.tests.length }) : m.tests_title()}</button
				>
			</nav>
		{/if}
		{#if tab === 'output' || !workspace.hasTests}<button type="button" class="button plain" onclick={() => workspace.clearOutput()}>{m.output_clear()}</button>{/if}
	</header>
	{#if tab === 'tests' && workspace.hasTests}<TestList {workspace} hidden={hiddenTests} />{:else}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls) -->
	<div class="output" role="log" aria-labelledby="output-title" tabindex="0" bind:this={list} onscroll={({ currentTarget: list }) => (atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30)}>
		{#each workspace.output as entry (entry.key)}
			<div class="entry is-{entry.kind}">
				{#if entry.place}
					<button type="button" class="place" onclick={() => workspace.goTo(entry.place!)}>{entry.text}</button>
				{:else}{entry.text}{/if}
				{#if entry.object}
					<button type="button" class="add" onclick={() => workspace.addToBench(entry.object!)}>{m.bench_add()}</button>
				{/if}
			</div>
		{/each}
	</div>
	<form
		onsubmit={(e) => {
			e.preventDefault();
			void workspace.input(line);
			line = '';
		}}
	>
		<label for="program-input">{m.output_input()}</label>
		<input id="program-input" class="input" autocomplete="off" autocapitalize="off" spellcheck="false" bind:value={line} disabled={!workspace.running} />
		<button class="button" disabled={!workspace.running}>{m.output_send()}</button>
	</form>
	{/if}
</section>

<style>
	section {
		display: flex;
		height: 250px;
		flex: none;
		flex-direction: column;
		overflow: hidden;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 6px 0 24px;
		border-bottom: 1px solid var(--line);
	}
	h2 {
		font-size: 16px;
		font-weight: 600;
	}
	.hidden {
		display: none;
	}
	nav {
		display: flex;
		margin-left: -16px;
	}
	nav button {
		min-height: 46px;
		padding: 0 16px;
		border: 0;
		border-bottom: 3px solid transparent;
		background: transparent;
		cursor: pointer;
	}
	nav button:hover {
		background: var(--hover);
	}
	nav button:focus-visible {
		outline-offset: -3px;
	}
	nav button[aria-current] {
		border-bottom-color: var(--accent);
		font-weight: 700;
	}
	.output {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 8px 24px;
		font: 15px/1.55 var(--mono);
	}
	.output:focus-visible {
		outline-offset: -3px;
	}
	.entry {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.is-error {
		color: var(--error);
	}
	.is-info,
	.is-input {
		color: var(--muted);
	}
	.is-success {
		color: var(--ok);
	}
	.is-call {
		color: var(--ink);
		font-weight: 600;
	}
	.is-value {
		color: var(--type);
	}
	.place {
		padding: 0;
		border: 0;
		background: transparent;
		text-align: left;
		text-decoration: underline;
		text-underline-offset: 3px;
		white-space: pre-wrap;
		cursor: pointer;
	}
	.add {
		min-height: 32px;
		margin-left: 10px;
		padding: 0 12px;
		border: 1px solid var(--strong);
		border-radius: 10px;
		background: var(--surface);
		color: var(--ink);
		font: 600 14px var(--sans);
		cursor: pointer;
	}
	form {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 12px 12px 24px;
	}
	form .input {
		flex: 1;
		min-width: 0;
		color: var(--ink);
		font: 15px var(--mono);
	}
	form .input:disabled {
		border-color: var(--line);
	}
</style>
