<script lang="ts">
	import { zipSync } from 'fflate';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { checkCopies, copyFiles, type CopyRow, type TaskCourse, type TaskDetails } from '../account/teaching';
	import { sharing } from '../account/sharing.svelte';
	import { account } from '../account/user.svelte';
	import { fileName } from '../project/project';
	import { momentOf, timeOf } from './dates';
	import TestSquares from './TestSquares.svelte';

	/** What the students of a course have made of a task. */
	let { task, course }: { task: TaskDetails; course: TaskCourse } = $props();
	let rows = $state.raw<CopyRow[] | null>(null);
	let problem = $state('');
	let show = $state(true);
	let progress = $state('');
	const started = $derived((rows ?? []).filter((row) => row.project));
	const begun = $derived((rows ?? []).filter((row) => row.project || row.with.length).length);
	const over = $derived(started.filter((row) => row.over));
	const hasTests = $derived(!!task.published?.tests.length);

	async function refresh() {
		try {
			rows = await api<CopyRow[]>('GET', `tasks/${task.id}/courses/${course.id}`);
		} catch (error) {
			problem = explain(error);
		}
	}
	$effect(() => {
		void refresh();
		const timer = setInterval(() => !document.hidden && void refresh(), 10_000);
		const ignore = sharing.listen(refresh);
		return () => {
			clearInterval(timer);
			ignore();
		};
	});

	async function work(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
		progress = '';
		await refresh();
	}
	let minutes = $state(localStorage.getItem('request-minutes') === '90' ? 90 : 45);
	const ask = (project: string) => work(() => api('POST', `projects/${project}/request`, { minutes }));
	const check = () => {
		progress = m.check_starting();
		void work(() => checkCopies(task.id, over.map((row) => row.project!), (done) => (progress = m.check_progress({ done: done + 1, all: over.length }))));
	};
	const download = () =>
		void work(async () => {
			const all: Record<string, Uint8Array> = {};
			for (const row of started.filter((row) => row.open)) {
				for (const [path, data] of await copyFiles(row.project!)) all[`${fileName(row.name)}/${path}`] = data;
			}
			const link = document.createElement('a');
			link.href = URL.createObjectURL(new Blob([zipSync(all) as BlobPart], { type: 'application/zip' }));
			link.download = `${fileName(`${task.title} ${course.name}`)}.zip`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		});

	/** What the check says about the result from the student's browser. */
	function verdict({ own, check }: CopyRow): { text: string; differs: boolean } {
		if (!check) return { text: m.check_not_yet(), differs: false };
		if (!own || own.hash !== check.hash) return { text: '', differs: false };
		const passed = (id: string, results: { id: string; status: string }[]) => results.some((r) => r.id === id && r.status === 'passed');
		const differs = own.results.some((r) => passed(r.id, own.results) !== passed(r.id, check.results));
		return { text: differs ? m.check_differs() : m.check_same(), differs };
	}
</script>

{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
{#if rows}
	<div class="page-head">
		<p>{m.copies_started({ count: begun, all: rows.length })}</p>
		<div class="actions">
			{#if hasTests}<label class="check"><input type="checkbox" bind:checked={show} />{m.results_show()}</label>{/if}
			{#if started.some((row) => row.open)}<button type="button" class="button" disabled={!!progress} onclick={download}>{m.copies_zip()}</button>{/if}
			{#if hasTests && over.length}<button type="button" class="button primary" disabled={!!progress} onclick={check}>{m.check_all()}</button>{/if}
		</div>
	</div>
	{#if progress}<p role="status">{progress}</p>{/if}
	<div class="table">
		<table>
			<thead>
				<tr>
					<th scope="col">{m.user_name()}</th>
					{#if hasTests}<th scope="col">{m.results_own()}</th>{#if over.length}<th scope="col">{m.results_check()}</th>{/if}{/if}
					<th scope="col">{m.copies_changed()}</th>
					<th scope="col">{m.copies_code()}</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as row (row.user)}
					{const checked = $derived(verdict(row))}
					<tr>
						<th scope="row">{row.name}{#if row.with.length}<br /><span class="muted">{m.copies_with({ names: row.with.join(', ') })}</span>{/if}</th>
						{#if hasTests}
							<td>{#if !show}<span class="muted">{m.results_hidden()}</span>{:else if row.own}<TestSquares results={row.own.results} />{:else if row.project}<span class="muted">{m.tests_none_short()}</span>{/if}</td>
							{#if over.length}
								<td>
									{#if !row.project || !row.over}<span class="muted">–</span>
									{:else if !show}<span class="muted">{m.results_hidden()}</span>
									{:else}
										{#if row.check}<TestSquares results={row.check.results} />{/if}
										<span class={checked.differs ? 'error-text' : 'muted'}>{checked.text}</span>
									{/if}
								</td>
							{/if}
						{/if}
						<td class="muted">{row.project ? momentOf(row.changed) : row.with.length ? '' : m.task_not_started()}</td>
						<td>
							{#if row.open}
								<a href="#/s/{row.project}">{m.action_open()}</a>{#if row.share?.until}<span class="muted">, {m.share_until({ time: timeOf(row.share.until) })}</span>{/if}
							{:else if row.share?.asked}
								<span class="muted">{m.request_waiting()}</span>
								<button type="button" class="link-button" onclick={() => work(() => sharing.end(row.project!, account.user!.id))}>{m.share_take_back()}</button>
							{:else if row.project}
								<button type="button" class="link-button" aria-label={m.request_from({ name: row.name })} onclick={() => ask(row.project!)}>{m.request_access()}</button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if started.length > over.length}
		<p class="muted">
			{m.request_text()}
			<label class="check">{m.request_minutes()} <select class="input" bind:value={minutes} onchange={() => localStorage.setItem('request-minutes', String(minutes))}>{#each [45, 90] as count (count)}<option value={count}>{m.share_option({ count })}</option>{/each}</select></label>
		</p>
	{/if}
	{#if hasTests}<p class="muted">{m.results_text()}</p>{/if}
{/if}

<style>
	th .muted {
		font-weight: 400;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 18px;
	}
</style>
