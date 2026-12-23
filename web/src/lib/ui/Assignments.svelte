<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { sharing } from '../account/sharing.svelte';
	import { momentOf } from './dates';
	import NameDialog from './NameDialog.svelte';

	interface Assignment {
		task: string;
		title: string;
		text: string;
		course: string;
		due: number | null;
		project: string | null;
		tests: number;
		passed: number | null;
		/** Copies of others that the student works on, in a software project. */
		shared: { project: string; owner: string }[];
	}
	let assignments = $state.raw<Assignment[] | null>(null);
	let problem = $state('');
	let joining = $state(false);
	let all = $state(false);
	const now = Date.now();
	const current = $derived((assignments ?? []).filter((a) => !a.due || a.due > now));
	const over = $derived((assignments ?? []).filter((a) => a.due && a.due <= now).reverse());

	async function refresh() {
		try {
			assignments = await api<Assignment[]>('GET', 'assignments');
		} catch (error) {
			problem = explain(error);
		}
	}
	void refresh();
	$effect(() => sharing.listen(refresh));

	async function open(task: string, shared?: string) {
		problem = '';
		try {
			const { project } = await api<{ project: string }>('POST', `tasks/${task}/open${shared ? `?project=${shared}` : ''}`);
			await goto(`#/s/${project}`);
		} catch (error) {
			problem = explain(error);
		}
	}

	async function join(code: string) {
		problem = '';
		try {
			await api('POST', 'join', { code });
		} catch (error) {
			problem = explain(error);
		}
		await refresh();
	}
</script>

{#snippet card(a: Assignment)}
	<li>
		<p class="course">{a.course}</p>
		<h3>{a.title}</h3>
		<p class="text">{a.text}</p>
		<p class="muted">{!a.due ? m.task_no_due() : a.due > now ? m.task_until({ time: momentOf(a.due) }) : m.task_over({ time: momentOf(a.due) })}</p>
		{#if a.passed !== null && a.tests}
			<progress max={a.tests} value={a.passed} aria-hidden="true"></progress>
			<p>{m.tests_passed({ passed: a.passed, all: a.tests })}</p>
		{:else if a.project || !a.shared.length}<p>{a.project ? (a.tests ? m.tests_none_short() : m.task_started()) : m.task_not_started()}</p>{/if}
		{#each a.shared as other (other.project)}
			<button type="button" class={['button', !a.project && 'primary']} onclick={() => open(a.task, other.project)}>{m.task_join_in({ name: other.owner })}</button>
		{/each}
		<button type="button" class={['button', a.due && a.due > now && (a.project || !a.shared.length) && 'primary']} onclick={() => open(a.task)}
			>{a.project ? m.task_continue() : a.shared.length ? m.task_begin_own() : m.task_begin()}</button
		>
	</li>
{/snippet}

{#if assignments}
	<section>
		<div class="page-head">
			<h1>{m.tasks_current()}</h1>
			<button type="button" class="button plain" onclick={() => (joining = true)}>{m.course_join()}</button>
		</div>
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		{#if current.length}<ul>{#each current as a (a.task)}{@render card(a)}{/each}</ul>{:else}<p class="muted">{m.tasks_none()}</p>{/if}
		{#if over.length}
			<button type="button" class="link-button" aria-expanded={all} onclick={() => (all = !all)}>{all ? m.tasks_hide_over() : m.tasks_show_over({ count: over.length })}</button>
			{#if all}<ul>{#each over as a (a.task)}{@render card(a)}{/each}</ul>{/if}
		{/if}
	</section>
{/if}
{#if joining}<NameDialog title={m.course_join()} label={m.course_code()} current="" action={m.course_join_action()} ondone={join} onclose={() => (joining = false)} />{/if}

<style>
	section {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 14px;
	}
	h1 {
		font-size: 28px;
		letter-spacing: -0.01em;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
		gap: 20px;
		margin: 0;
		padding: 0;
	}
	li {
		display: flex;
		padding: 20px 22px;
		flex-direction: column;
		gap: 6px;
		border-radius: 20px;
		background: var(--surface);
		list-style: none;
	}
	.course {
		color: var(--accent);
		font-size: 15px;
		font-weight: 600;
	}
	h3 {
		font-size: 20px;
		overflow-wrap: anywhere;
	}
	.text {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		white-space: pre-line;
	}
	progress {
		width: 100%;
		height: 8px;
		margin-top: 6px;
		overflow: hidden;
		border: 0;
		border-radius: 4px;
		background: var(--line);
		appearance: none;
	}
	progress::-webkit-progress-bar {
		background: var(--line);
	}
	progress::-webkit-progress-value {
		background: var(--ok);
	}
	progress::-moz-progress-bar {
		background: var(--ok);
	}
	.button {
		align-self: flex-start;
		margin-top: 8px;
	}
	.page-head .button {
		margin: 0;
	}
	.link-button {
		align-self: flex-start;
	}
</style>
