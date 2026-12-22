<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Workspace } from '../workspace.svelte';

	let { workspace }: { workspace: Workspace } = $props();
	let line = $state('');
	let list: HTMLElement;
	let atEnd = true;

	// Follows new text, unless the user has scrolled up.
	$effect(() => {
		void workspace.output;
		if (atEnd) list.scrollTop = list.scrollHeight;
	});
</script>

<section class="card" aria-labelledby="output-title">
	<header>
		<h2 id="output-title">{m.output_title()}</h2>
		<button type="button" class="button plain" onclick={() => workspace.clearOutput()}>{m.output_clear()}</button>
	</header>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls) -->
	<div class="output" role="log" aria-labelledby="output-title" tabindex="0" bind:this={list} onscroll={() => (atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30)}>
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
