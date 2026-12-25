<script lang="ts">
	import { m } from '../paraglide/messages';
	import TestList from './TestList.svelte';
	import type { Workspace } from '../workspace.svelte';
	import { noFill } from './noFill';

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
	/** Whether the end is shown, also when there is more to come. */
	let following = true;
	let top = 0;
	let frame = 0;
	/** Where the end was when the user began to scroll down, and when that went on last. */
	let goal = { top: 0, time: 0 };
	/** A finger is on it. */
	let touched = false;

	/** Gliding on would undo in some browsers what the user is about to do. */
	function up() {
		if (!list || list.scrollTop <= 0) return;
		following = false;
		cancelAnimationFrame(frame);
	}
	function touch(down: boolean) {
		touched = down;
		follow();
	}

	const rest = (list: HTMLElement) => list.scrollHeight - list.clientHeight - list.scrollTop;

	function onscroll({ currentTarget: list }: { currentTarget: HTMLElement }) {
		// Only the user goes up: this file scrolls down, and the browser is told
		// not to move the text when old lines go.
		if (list.scrollTop < top - 1 && rest(list) > 2) following = false;
		else if (rest(list) <= 4 && list.scrollTop !== top) following = true;
		else if (list.scrollTop > top && !following) {
			// New text may come faster than one can scroll, so it is enough to reach the end of before.
			const time = performance.now();
			goal = { top: time - goal.time > 200 ? list.scrollHeight - list.clientHeight : goal.top, time };
			if (list.scrollTop >= goal.top - 60) {
				following = true;
				top = list.scrollTop;
				follow();
			}
		}
		top = list.scrollTop;
	}

	/** Glides to the end, unless the user has scrolled up. */
	function follow() {
		cancelAnimationFrame(frame);
		if (!list) return;
		list.style.overflowAnchor = following ? 'none' : '';
		if (!following || touched) return;
		// Up since the last time, but the event is yet to come.
		if (list.scrollTop < top - 1 && rest(list) > 2) return void (following = false);
		let step = Math.ceil(rest(list) * 0.22);
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) step = rest(list);
		// A lot of text at once: only the last part of the way is to be seen.
		step = Math.max(step, rest(list) - 2 * list.clientHeight);
		if (step > 0) list.scrollTop += step;
		top = list.scrollTop;
		if (rest(list) > 1) frame = requestAnimationFrame(follow);
	}
	$effect(() => {
		void workspace.output;
		follow();
		return () => cancelAnimationFrame(frame);
	});

	/** Starts at the end, and stays there when the size changes. */
	function stay(list: HTMLElement) {
		following = true;
		top = 0;
		const observer = new ResizeObserver(() => {
			if (!following) return;
			list.scrollTop = list.scrollHeight;
			top = list.scrollTop;
		});
		observer.observe(list);
		return () => observer.disconnect();
	}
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
		{#if tab === 'output' || !workspace.hasTests}<button type="button" class="button plain small" onclick={() => workspace.clearOutput()}>{m.output_clear()}</button>{/if}
	</header>
	{#if tab === 'tests' && workspace.hasTests}<TestList {workspace} hidden={hiddenTests} />{:else}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (it scrolls) -->
	<div class="output" role="log" aria-labelledby="output-title" tabindex="0" bind:this={list} {@attach stay} {onscroll}
		onwheel={(e) => e.deltaY < 0 && up()}
		onkeydown={(e) => ['ArrowUp', 'PageUp', 'Home'].includes(e.key) && up()}
		ontouchstart={() => touch(true)} ontouchend={() => touch(false)} ontouchcancel={() => touch(false)}>
		{#each workspace.output as entry (entry.key)}
			{const later = $derived(workspace.later.get(entry.key))}
			<div class={['entry', `is-${entry.kind}`, { later: later === 0 }]}>
				{#if entry.place}
					<button type="button" class="place" onclick={() => workspace.goTo(entry.place!)}>{entry.text}</button>
				{:else if later}{entry.text.slice(0, later)}<span class="later">{entry.text.slice(later)}</span>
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
		<input id="program-input" class="input" {...noFill} autocapitalize="off" spellcheck="false" bind:value={line} disabled={!workspace.running} />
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
		min-height: 46px;
		align-items: center;
		justify-content: space-between;
		padding: 0 8px 0 24px;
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
	/* Not printed yet at the step that the debugger shows. */
	.later {
		opacity: 0.45;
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
