<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import type { CopyTask } from '../account/task.svelte';
	import Compare from './Compare.svelte';
	import { momentOf } from './dates';
	import Dialog from './Dialog.svelte';

	let { task }: { task: CopyTask } = $props();
	const info = $derived(task.info);
	const { project } = $derived(task.connection);
	let problem = $state('');
	/** Two versions of the files: the student's and another one. */
	let shown = $state.raw<{ kind: 'template' | 'solution'; texts: Record<string, string> } | null>(null);
	let path = $state('');
	const paths = $derived(!shown ? [] : shown.kind === 'template' ? info.conflicts : Object.keys(shown.texts).filter((path) => path.endsWith('.java')).sort());
	const file = $derived(paths.includes(path) ? path : paths[0]);

	async function show(kind: 'template' | 'solution', first = '') {
		problem = '';
		try {
			shown = { kind, texts: await api<Record<string, string>>('GET', `projects/${task.connection.id}/${kind}`) };
			path = first;
		} catch (error) {
			problem = explain(error);
		}
	}

	async function settle(take: boolean) {
		const theirs = shown!.texts[file];
		if (take) {
			if (theirs === undefined) project.remove(file);
			else if (project.text(file)) project.setText(file, theirs);
			else project.addText(file, theirs);
		}
		try {
			await task.settle(file);
			if (!info.conflicts.length) shown = null;
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<section class="card">
	<p class="course">{info.course}</p>
	<h2>{info.title}</h2>
	{#if info.due}<p class="muted">{info.over ? m.task_over({ time: momentOf(info.due) }) : m.task_until({ time: momentOf(info.due) })}</p>{/if}
	{#if info.conflicts.length}
		<div class="note">
			<p>{m.task_conflict()}</p>
			{#each info.conflicts as path (path)}<button type="button" class="link-button" onclick={() => show('template', path)}>{m.task_compare({ file: path })}</button>{/each}
		</div>
	{/if}
	<p class="text">{info.text}</p>
	{#if info.team}<p>{m.task_team_text()}</p>{/if}
	{#if info.solution}<button type="button" class="button" onclick={() => show('solution')}>{m.task_solution_show()}</button>{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	<p class="muted">{info.over ? m.task_after() : info.due ? m.task_before() : m.task_no_end()}</p>
</section>

{#if shown && file}
	<Dialog title={shown.kind === 'template' ? m.task_template_changed() : m.task_solution()} width="1100px" onclose={() => (shown = null)}>
		<select class="input" aria-label={m.history_file()} bind:value={path}>{#each paths as p (p)}<option value={p}>{p}</option>{/each}</select>
		<div class="compare">
			{#key file}<Compare left={project.text(file)?.toString() ?? ''} right={shown.texts[file] ?? ''} leftTitle={m.task_mine()} rightTitle={shown.kind === 'template' ? m.task_template() : m.task_solution()} />{/key}
		</div>
		{#snippet actions()}
			{#if shown?.kind === 'template' && task.connection.info.mayWrite}
				<button type="button" class="button primary" onclick={() => settle(false)}>{m.task_keep_mine()}</button>
				<button type="button" class="button" onclick={() => settle(true)}>{m.task_take_template()}</button>
			{:else}
				<button type="button" class="button" onclick={() => (shown = null)}>{m.action_close()}</button>
			{/if}
		{/snippet}
	</Dialog>
{/if}

<style>
	section {
		display: flex;
		min-height: 200px;
		padding: 20px 24px;
		flex: 1;
		flex-direction: column;
		gap: 12px;
		overflow: auto;
	}
	.course {
		color: var(--accent);
		font-weight: 600;
	}
	h2 {
		font-size: 24px;
		letter-spacing: -0.01em;
	}
	.text {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.button {
		align-self: flex-start;
	}
	.note {
		padding: 12px 16px;
		border-radius: 14px;
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	.compare {
		display: flex;
		height: 56vh;
		flex-direction: column;
	}
</style>
