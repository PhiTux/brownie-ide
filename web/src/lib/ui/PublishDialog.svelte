<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import { prepareTests, publish, type Prepared, type TaskDetails } from '../account/teaching';
	import Dialog from './Dialog.svelte';
	import DueField from './DueField.svelte';

	/** quick: publishes at once, if there is nothing to decide about; due: asks until when, beginning with this. */
	let { task, quick = false, due, onpublished, onclose }: { task: TaskDetails; quick?: boolean; due?: number | null; onpublished: (due?: number | null) => void; onclose: () => void } = $props();
	let prepared = $state.raw<Prepared | null>(null);
	let problem = $state('');
	let busy = $state(false);
	// svelte-ignore state_referenced_locally
	let until = $state(due ?? null);
	// svelte-ignore state_referenced_locally
	let hidden = $state<string[]>(task.published?.hidden ?? []);
	// svelte-ignore state_referenced_locally
	prepareTests(task).then(
		(result) => {
			prepared = result;
			if (quick && due === undefined && !result.tests.length && !result.errors.length && !result.left.length) void submit();
		},
		(error) => (problem = explain(error))
	);
	const classes = $derived([...new Set(prepared?.tests.map((test) => test.class.replace(/\$.*/, '')))]);
	const failed = $derived(prepared?.results.filter((result) => result.status === 'failed') ?? []);

	async function submit() {
		if (busy || !prepared) return;
		busy = true;
		problem = '';
		try {
			await publish(task.id, prepared, hidden.filter((name) => classes.includes(name)));
			onpublished(due === undefined ? undefined : until);
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog title={m.publish_title()} {onclose} onsubmit={submit} width="680px">
	{#if !prepared && !problem}
		<p role="status">{m.publish_preparing()}</p>
	{:else if prepared?.errors.length}
		<p class="error-text">{task.solution ? m.publish_errors() : m.publish_errors_project()}</p>
		<ul>{#each prepared.errors.slice(0, 10) as error, i (i)}<li class="code">{error.file}:{error.line} {error.message}</li>{/each}</ul>
	{:else if prepared}
		{#if !prepared.tests.length}
			<p>{m.publish_no_tests()}</p>
		{:else}
			<p class={{ 'error-text': failed.length && task.solution }}>{!task.solution ? m.publish_no_solution() : failed.length ? m.publish_failing({ count: failed.length }) : m.publish_passing({ count: prepared.tests.length })}</p>
			{#each classes as name (name)}
				<fieldset>
					<legend>{name}</legend>
					<ul>
						{#each prepared.tests.filter((test) => test.class.replace(/\$.*/, '') === name) as test (test.id)}
							{const result = $derived(prepared.results.find((r) => r.id === test.id))}
							<li>
								<span class={result?.status}>{result?.status === 'passed' ? m.test_passed() : result?.status === 'skipped' ? m.test_skipped() : m.test_open()}</span>
								{test.name}{#if result?.message}<br /><span class="muted">{result.message}</span>{/if}
							</li>
						{/each}
					</ul>
					<label class="check"><input type="checkbox" value={name} bind:group={hidden} />{m.publish_hidden()}</label>
				</fieldset>
			{/each}
		{/if}
		{#if prepared.left.length}<p class="error-text">{m.publish_left({ files: prepared.left.join(', ') })}</p>{/if}
		{#if task.published}<p class="muted">{m.publish_text()}</p>{/if}
	{/if}
	{#if due !== undefined}<DueField bind:due={until} />{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!prepared || !!prepared.errors.length || busy}>{failed.length && task.solution ? m.publish_anyway() : m.publish_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding: 3px 0;
		overflow-wrap: anywhere;
	}
	.code {
		font: 14px/1.5 var(--mono);
	}
	fieldset {
		min-width: 0;
		padding: 8px 16px 10px;
		border: 1px solid var(--line);
		border-radius: 14px;
	}
	legend {
		padding: 0 6px;
		font-weight: 700;
	}
	li span:first-child {
		display: inline-block;
		min-width: 92px;
		color: var(--error);
		font-weight: 600;
	}
	li .passed {
		color: var(--ok) !important;
	}
</style>
