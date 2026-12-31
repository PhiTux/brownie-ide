<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '../paraglide/messages';
	import { clearedAt, terminalText, withPlaces, type Piece } from '../python/terminal';
	import type { OutputEntry, PythonWorkspace } from '../python/workspace.svelte';
	import { timeOf } from './dates';
	import Close from './icons/Close.svelte';
	import Log from './Log.svelte';
	import { noFill } from './noFill';

	/** The output of programs, and the prompt of Python below it, both as in a terminal. */
	let { workspace }: { workspace: PythonWorkspace } = $props();
	let field = $state<HTMLTextAreaElement>();
	let text = $state('');
	/** What was typed before, and which of it is shown; the length of it: what is new. */
	const history: string[] = [];
	let place = 0;
	let draft = '';
	/** More of the names than the first ones would only be in the way. */
	let names = $state.raw<string[]>([]);

	/** What is on the line of the cursor already when the program waits for the rest. */
	const question = $derived.by(() => {
		const last = workspace.output.at(-1);
		if (!workspace.waiting || !last?.fd) return null;
		return { key: last.key, at: last.text.lastIndexOf('\n') + 1 };
	});
	/** Only what is left after the screen was cleared. */
	const shown = $derived.by(() => {
		const { output } = workspace;
		const index = output.findLastIndex((entry) => entry.fd === 1 && clearedAt(entry.text) > 0);
		return index < 0 ? output : output.slice(index);
	});
	/** Where the last program begins. What is above it is from before. */
	const begin = $derived(shown.findLastIndex((entry) => entry.started));
	const isFile = (path: string) => workspace.paths.includes(path);
	function pieces(entry: OutputEntry, from: number, to?: number): Piece[] {
		if (!entry.fd) return [{ text: entry.text.slice(from, to) }];
		const parts = terminalText(entry.text.slice(from, to));
		return entry.fd === 2 ? withPlaces(parts, isFile) : parts;
	}
	/** The parts of an entry: printed by the step that the debugger shows, and later. */
	function halves(entry: OutputEntry): { later: boolean; pieces: Piece[] }[] {
		const begin = entry.fd === 1 ? clearedAt(entry.text) : 0;
		const end = question?.key === entry.key ? question.at : entry.text.length;
		const at = workspace.later.get(entry.key);
		if (at === undefined) return [{ later: false, pieces: pieces(entry, begin, end) }];
		const middle = Math.max(begin, Math.min(at, end));
		return [
			{ later: false, pieces: pieces(entry, begin, middle) },
			{ later: true, pieces: pieces(entry, middle, end) }
		];
	}
	const prompt = $derived.by(() => {
		if (question) return terminalText(workspace.output.at(-1)!.text.slice(question.at)).map((piece) => piece.text).join('');
		return workspace.running ? '' : '>>>';
	});

	$effect(() => {
		// Whoever is asked something wants to answer.
		if (workspace.waiting) field?.focus();
	});

	// After a program with a window one goes on here, unless one is writing the program.
	let before: typeof workspace.running = null;
	$effect(() => {
		const { running } = workspace;
		if (before === 'program' && !running && workspace.live && !document.activeElement?.closest('.cm-editor')) field?.focus();
		before = running;
	});

	async function put(value: string, at = value.length) {
		text = value;
		await tick();
		field?.setSelectionRange(at, at);
	}

	async function submit() {
		names = [];
		if (workspace.running || workspace.waiting) {
			workspace.input(text);
			text = '';
			return;
		}
		// A line with nothing but space ends what began with a colon.
		const source = text.replace(/\n[ \t]+$/, '\n');
		if (!source.trim()) return void (text = '');
		text = '';
		if (!(await workspace.evaluate(source))) {
			const last = source.trimEnd().split('\n').at(-1)!;
			const indent = /^[ \t]*/.exec(last)![0] + (/:\s*(#.*)?$/.test(last) ? '    ' : '');
			return void put(`${source.replace(/\n$/, '')}\n${indent}${text}`);
		}
		if (history.at(-1) !== source.trimEnd()) history.push(source.trimEnd());
		place = history.length;
	}

	function recall(direction: 1 | -1) {
		const next = place + direction;
		if (next < 0 || next > history.length) return;
		if (place === history.length) draft = text;
		place = next;
		void put(place === history.length ? draft : history[place]);
	}

	async function complete() {
		const at = field!.selectionStart;
		const before = text.slice(0, at);
		if (!/[\p{L}\p{N}_.]$/u.test(before)) return put(`${before}    ${text.slice(at)}`, at + 4);
		const found = await workspace.names(before);
		if (!found?.names.length || field?.selectionStart !== at) return;
		let common = found.names[0];
		for (const name of found.names) while (!name.startsWith(common)) common = common.slice(0, -1);
		names = found.names.length > 1 && common === found.word ? found.names : [];
		await put(before.slice(0, at - found.word.length) + common + text.slice(at), at - found.word.length + common.length);
	}
	function take(name: string) {
		const at = field!.selectionStart;
		const before = text.slice(0, at).replace(/[\p{L}\p{N}_]*$/u, '');
		names = [];
		void put(before + name + text.slice(at), before.length + name.length);
		field!.focus();
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		const { selectionStart: from, selectionEnd: to } = field!;
		const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
		if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) void submit();
		else if (e.key === 'Tab' && !e.shiftKey && !workspace.running && text.trim()) void complete();
		else if (e.key === 'ArrowUp' && !workspace.running && from === to && !text.slice(0, from).includes('\n')) recall(-1);
		else if (e.key === 'ArrowDown' && !workspace.running && from === to && !text.slice(to).includes('\n')) recall(1);
		else if (e.key === 'Escape' && names.length) names = [];
		else if (ctrl && e.key === 'c' && from === to && !getSelection()?.toString() && (workspace.running || text)) {
			if (workspace.running) void workspace.stop();
			else text = '';
		} else if (ctrl && e.key === 'd' && workspace.waiting && !text) workspace.endInput();
		else if (ctrl && e.key === 'l') workspace.clearOutput();
		else return;
		e.preventDefault();
	}

	/** To the prompt, unless something was selected to copy it. */
	function click(e: MouseEvent) {
		if ((e.target as Element).closest('button') || getSelection()?.toString()) return;
		field?.focus({ preventScroll: true });
	}
</script>

<section class="card" aria-labelledby="console-title">
	<header>
		<h2 id="console-title">{m.python_console()}</h2>
		<button type="button" class="button plain small" onclick={() => workspace.clearOutput()}>{m.output_clear()}</button>
	</header>
	<Log changed={[workspace.output, workspace.waiting, workspace.ready, workspace.running, text, names]} labelledby="console-title" onclick={click}>
		{#each shown as entry, index (entry.key)}
			{#if entry.started}<div class={['entry', 'is-call', 'start', { old: index < begin }]}><span>{entry.text} · {timeOf(entry.started)}</span></div>
			{:else}<span class={['entry', `is-${entry.kind}`, { block: !entry.fd && entry.kind !== 'input', old: index < begin }]}
				>{#each halves(entry) as half, i (i)}<span class={{ later: half.later }}
						>{#each half.pieces as piece, j (j)}{#if piece.place}<button type="button" class="place" onclick={() => workspace.goTo(piece.place!)}>{piece.text}</button>{:else if piece.color !== undefined || piece.bold}<span class={['colored', { bold: piece.bold }]} style:--color={piece.color === undefined ? undefined : `var(--terminal-${piece.color % 8})`}>{piece.text}</span>{:else}{piece.text}{/if}{/each}</span
					>{/each}</span
			>{/if}
		{/each}
		{#if workspace.ready}
			<div class={['prompt', { idle: !workspace.running }]}>
				{#if prompt}<label for="console-input">{prompt}</label>{/if}
				<textarea
					id="console-input"
					aria-label={workspace.running ? m.python_input() : m.python_prompt()}
					{...noFill}
					rows={text.split('\n').length}
					wrap="off"
					autocapitalize="off"
					spellcheck="false"
					bind:this={field}
					bind:value={text}
					oninput={() => (names = [])}
					{onkeydown}
				></textarea>
			</div>
			{#if names.length}
				<div class="names">
					{#each names.slice(0, 60) as name (name)}<button type="button" onclick={() => take(name)}>{name}</button>{/each}
					{#if names.length > 60}<span>{m.debug_more({ count: names.length - 60 })}</span>{/if}
					<button type="button" aria-label={m.action_close()} onclick={() => (names = [])}><Close /></button>
				</div>
			{/if}
		{/if}
	</Log>
</section>

<style>
	section {
		--terminal-0: var(--muted);
		--terminal-1: var(--error);
		--terminal-2: var(--ok);
		--terminal-3: light-dark(#8a6100, #ffd166);
		--terminal-4: light-dark(#1f47d6, #9db5ff);
		--terminal-5: var(--number);
		--terminal-6: light-dark(#0b6b78, #7fdcec);
		--terminal-7: var(--ink);
		display: flex;
		height: 250px;
		flex: none;
		flex-direction: column;
		overflow: hidden;
	}
	header {
		display: flex;
		min-height: 30px;
		flex: none;
		align-items: center;
		justify-content: space-between;
		padding: 0 8px 0 24px;
		border-bottom: 1px solid var(--line);
	}
	@media (pointer: fine) {
		header {
			--small: 24px;
		}
	}
	h2 {
		font-size: 14px;
		font-weight: 600;
	}
	.entry {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.block {
		display: block;
	}
	.later {
		opacity: 0.45;
	}
	.is-error {
		color: var(--error);
	}
	.is-info {
		color: var(--muted);
	}
	.is-input {
		color: var(--accent);
	}
	.is-call {
		font-weight: 600;
	}
	.colored {
		color: var(--color, inherit);
	}
	/* A line over the whole width, before each program. */
	.start {
		display: flex;
		align-items: center;
	}
	.start::after {
		content: '';
		min-width: 24px;
		flex: 1;
		margin-left: 14px;
		border-top: 2px solid;
	}
	.start:not(:first-child) {
		margin-top: 12px;
	}
	/* Mistakes of before are not to be taken for new ones. */
	.old,
	.old .colored {
		color: var(--muted);
	}
	.old {
		opacity: 0.7;
	}
	/* Also of the programs before, so that one finds where each began. */
	.start {
		color: var(--accent);
	}
	.bold {
		font-weight: 700;
	}
	.place {
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.prompt {
		display: flex;
		align-items: flex-start;
		gap: 1ch;
	}
	label {
		flex: none;
		max-width: 70%;
		white-space: pre-wrap;
	}
	.idle label {
		color: var(--accent);
		font-weight: 600;
	}
	textarea {
		min-width: 60px;
		flex: 1;
		padding: 0;
		overflow-y: hidden;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--ink);
		font: inherit;
		tab-size: 4;
		resize: none;
	}
	.prompt:not(.idle) textarea {
		color: var(--accent);
	}
	.names {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px 0;
	}
	.names button {
		min-height: 30px;
		padding: 0 10px;
		border: 1px solid var(--button-line);
		border-radius: 8px;
		background: var(--button);
		font: inherit;
		cursor: pointer;
	}
</style>
