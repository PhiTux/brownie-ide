<script lang="ts">
	import { asset } from '$app/paths';
	import { goto } from '$app/navigation';
	import type { Snippet } from 'svelte';
	import { api, explain } from '../account/api';
	import { listProjects, type ServerEntry } from '../account/projects';
	import { account } from '../account/user.svelte';
	import type { Opened } from '../opened.svelte';
	import { m } from '../paraglide/messages';
	import type { Imported } from '../project/bluej';
	import { explainImportError, importNotes, readChosen, type Chosen, type TaskParts } from '../project/import';
	import { fileName } from '../project/project';
	import { momentOf, shortDayOf, timeOf } from './dates';
	import Dialog from './Dialog.svelte';
	import DropArea from './DropArea.svelte';
	import FullScreen from './FullScreen.svelte';
	import History from './History.svelte';
	import InviteDialog from './InviteDialog.svelte';
	import NameDialog from './NameDialog.svelte';
	import ReplaceDialog from './ReplaceDialog.svelte';
	import SettingsButton from './SettingsButton.svelte';
	import SharingBar from './SharingBar.svelte';
	import SolutionDialog from './SolutionDialog.svelte';
	import SolutionView from './SolutionView.svelte';
	import TaskNotice from './TaskNotice.svelte';
	import TaskTextDialog from './TaskTextDialog.svelte';

	interface Props {
		opened: Opened;
		name: string;
		/** What the runtime does; null: nothing worth telling. */
		doing: string | null;
		/** How much of the runtime is there, while it is loaded. */
		loading: number | null;
		failed: boolean;
		/** Whether another dialog is open. */
		busy: boolean;
		mayTest?: boolean;
		note: (kind: 'info' | 'error', text: string) => void;
		/** Takes what was imported into the project. */
		add: (imported: Imported, replace: boolean) => Promise<void>;
		/** Shows the text of the task, which has changed. */
		showTask: () => void;
		/** The program would have to end. */
		onleave: () => void;
		actions: Snippet;
		children: Snippet;
	}
	let { opened, name, doing, loading, failed, busy, mayTest = false, note, add, showTask, onleave, actions, children }: Props = $props();
	const { project, connection, task, solution, mayChange, canRename, mine, team, teaches, isSolution, origin, back, draft } = $derived(opened);

	let dialog = $state.raw<{ kind: 'replace'; files: string[]; imported: Imported } | { kind: 'rename-project' | 'history' | 'invite' | 'due' } | { kind: 'solution'; candidates: ServerEntry[] } | { kind: 'view-solution'; texts: Record<string, string> } | null>(null);
	const close = () => (dialog = null);
	/** Whether a dialog is open, here or in what is inside. */
	export const blocked = () => busy || !!dialog || newText !== null;
	/** A Markdown file that was dropped, while the task has a text already. */
	let newText = $state.raw<string | null>(null);

	function onkeydown(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
		// Never the page itself, as the browser would.
		e.preventDefault();
		if (!blocked() && !e.repeat) opened.saveVersion('saved').catch((error) => note('error', explain(error)));
	}

	async function describe(text: string, append: boolean) {
		if (!(await draft!.write(text, append))) note('error', m.import_text_too_long());
	}
	/** PDFs and Markdown are for the text of the task, not for the code. */
	async function takeParts({ text, pdfs }: TaskParts) {
		if (!draft!.details) await draft!.load();
		showTask();
		const { added, problems } = await draft!.addPdfs(pdfs);
		if (added.length) note('info', m.task_files_added({ files: added.join(', ') }));
		if (problems.length) note('error', problems.join(' '));
		if (!text || text === draft!.text.trim()) return;
		if (draft!.text.trim()) newText = text;
		else await describe(text, false);
	}

	/** Another project, dropped here, comes into this one. */
	async function dropped(chosen: Promise<Chosen[]>) {
		if (blocked()) return void chosen.catch(() => {});
		let files: Chosen[] = [];
		try {
			files = await chosen;
			if (!files.length) return;
			const { imported, parts, ...left } = await readChosen(files, { keepTests: mayTest, forTask: !!draft });
			if (parts) await takeParts(parts);
			if (!imported.texts.size && !imported.binaries.size) return;
			if (connection) {
				// The server takes 48 MB.
				const size = [...project.texts(), ...project.binaries(), ...imported.texts, ...imported.binaries].reduce((sum, [, content]) => sum + content.length, 0);
				if (size > 40 * 1024 * 1024) return note('error', m.error_too_large());
			}
			const notes = importNotes(left);
			if (notes) note('error', notes);
			const conflicts = project.conflicts(imported);
			if (conflicts.length) dialog = { kind: 'replace', files: conflicts, imported };
			else await add(imported, false);
		} catch (error) {
			note('error', explainImportError(error, files));
		}
	}

	const origins = { private: m.origin_private, template: m.task_template, solution: m.task_solution, own: m.origin_own, student: m.origin_student, shared: m.origin_shared };

	/** Until when students work on it. Nothing is handed in, which they look for here. */
	const work = $derived(task && !account.isTeacher && task.info.course ? task.info : null);
	// The end may come while it is open. Then the server says what is different.
	$effect(() => {
		if (!work?.due || work.over) return;
		const { due } = work;
		const timer = setInterval(() => Date.now() > due && task!.refresh().catch(() => {}), 5000);
		return () => clearInterval(timer);
	});
	const dueText = $derived(!work?.due ? m.task_no_due() : work.over ? m.task_over({ time: momentOf(work.due) }) : m.task_until({ time: momentOf(work.due) }));

	let picker: HTMLInputElement;

	/** As a project to try out. Only who looks at the copy of somebody else, as teachers do, stays there. */
	async function viewSolution() {
		if (mine || !account.isTeacher) return void goto(`#/tasks/${task!.info.task}/solution`);
		try {
			dialog = { kind: 'view-solution', texts: await api<Record<string, string>>('GET', `projects/${connection!.id}/solution`) };
		} catch (error) {
			note('error', explain(error));
		}
	}

	async function newSolution() {
		try {
			// Of a private project, it becomes the solution itself; a course gets a copy.
			const candidates = mine || connection!.info.kind === 'template' ? (await listProjects()).projects.filter((p) => p.task && p.id !== connection!.id && !p.solution) : [];
			dialog = { kind: 'solution', candidates };
		} catch (error) {
			note('error', explain(error));
		}
	}

	async function save() {
		const data = await project.toZip();
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' }));
		link.download = `${fileName(name)}.zip`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
	}

	/** Without the project, which can only be open with a login. */
	async function leaving() {
		await connection?.flush();
		await goto('#/');
	}
	const status = $derived.by(() => {
		if (opened.versionSaved) return m.project_saved_version();
		if (doing) return doing;
		if (solution) return m.solution_look();
		if (!connection) return m.project_saved();
		if (connection.state === 'connecting') return connection.blocked ? m.project_blocked_open() : m.project_offline();
		return connection.pending ? m.project_saving() : m.project_saved_account();
	});

	/** These take turns while one types. There is always room for the longest, so that nothing next to it moves. */
	const usual = $derived(connection ? [m.project_saved_account(), m.project_saving(), m.project_saved_version()].join('\n') : m.project_saved());

	/** Changes that nobody has yet would be lost. */
	const onbeforeunload = (e: BeforeUnloadEvent) => {
		if (connection?.pending) e.preventDefault();
	};

	// An iPad keeps the memory of pages that were left for a while.
	const onpagehide = () => onleave();
	const onpageshow = (e: PageTransitionEvent) => e.persisted && location.reload();
</script>

<svelte:head><title>{name} – Brownie</title></svelte:head>
<svelte:window {onpagehide} {onpageshow} {onkeydown} {onbeforeunload} />

{#if mayChange}<DropArea text={(project.language === 'python' ? m.python_drop() : m.project_drop()) + (draft ? `. ${m.task_drop()}` : '')} ondropped={(files) => void dropped(files)} />{/if}
<input
	type="file"
	accept={project.language === 'java' ? `.zip,.jar,.java,.bluej,.txt${draft ? ',.md,.pdf' : ''}` : undefined}
	multiple
	hidden
	bind:this={picker}
	onchange={() => {
		void dropped(Promise.resolve([...(picker.files ?? [])].map((file) => ({ path: file.name, file }))));
		picker.value = '';
	}}
/>
<div class={['workspace', project.language]}>
	<header>
		<div class="card project">
			<a href={back} aria-label={back.startsWith('#/tasks/') ? m.task_back() : m.app_overview()}><img src={asset('logo.webp')} alt="" width="36" height="36" /></a>
			<a class="back" href={back} aria-label={m.action_back()} title={m.action_back()}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M15.5 9H3M8 3.5 2.5 9 8 14.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
			<div>
				<h1>
					{#if canRename}<button type="button" title={m.project_rename()} onclick={() => (dialog = { kind: 'rename-project' })}>{name}</button>
					{:else if isSolution}{connection!.info.name}
					{:else if mine}{name}
					{:else}{connection!.info.owner}: {name}{/if}
				</h1>
				<span role="status" class={{ failed: failed }} data-usual={usual}>{status}</span>
			</div>
			{#if origin}
				<p class={['origin', origin.kind]} title={origin.course ? m.origin_of({ what: origins[origin.kind](), course: origin.course }) : undefined}>
					<strong>{origins[origin.kind]()}</strong>{' '}{#if origin.course || origin.kind === 'solution'}<span>{origin.course ?? m.origin_private()}</span>{/if}
				</p>
			{/if}
			{#if work}
				<button type="button" class="origin due" aria-haspopup="dialog" aria-label={dueText} title={m.due_title()} onclick={() => (dialog = { kind: 'due' })}>
					{#if !work.due}<strong>{m.due_none()}</strong>
					{:else if work.over}<strong>{m.due_over()}</strong>{' '}<span>{shortDayOf(work.due)}</span>
					{:else}<strong>{m.due_until({ day: shortDayOf(work.due) })}</strong>{' '}<span>{m.due_clock({ time: timeOf(work.due) })}</span>{/if}
				</button>
			{/if}
			{#if loading !== null}<progress max="1" value={loading} aria-label={status}></progress>{/if}
			{#if failed}<button type="button" class="button" onclick={() => location.reload()}>{m.action_retry()}</button>{/if}
		</div>
		<div class="card bar">
			{@render actions()}
		</div>
		<span class="space"></span>
		<div class="card bar">
			{#if task?.info.solution}<button type="button" class="button plain" onclick={viewSolution}>{m.task_solution()}</button>{/if}
			{#if teaches}
				{#if isSolution}<a class="button plain" href="#/s/{connection!.info.project}">{m.task_template()}</a>
				{:else if connection!.info.solution}<a class="button plain" href="#/s/{connection!.info.solution}">{m.task_solution()}</a>
				{:else}<button type="button" class="button plain" onclick={newSolution}>{m.solution_new()}</button>{/if}
			{/if}
			{#if solution?.copy}
				<button type="button" class="button plain" onclick={() => solution.compare().catch((error) => note('error', explain(error)))}>{m.solution_compare()}</button>
				<a class="button plain" href="#/s/{solution.copy}">{m.solution_to_mine()}</a>
			{/if}
			{#if mayChange}<button type="button" class="button plain" title={m.project_import_title()} onclick={() => picker.click()}>{m.project_import()}</button>{/if}
			{#if !account.user}
				<button type="button" class="button plain" onclick={() => void save()}>{m.action_zip()}</button>
			{/if}
			{#if connection?.info.mine && !isSolution && connection.info.kind !== 'template' && (team || !work?.over)}<button type="button" class="button plain" aria-label={team ? m.share_invite_team() : m.share_invite()} title={team ? m.share_invite_team() : m.share_invite()} onclick={() => (dialog = { kind: 'invite' })}>{team ? m.share_invite_action() : m.share_invite()}</button>{/if}
			{#if connection}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'history' })}>{m.action_history()}</button>{/if}
			{#if !account.user && account.server}<a class="button plain" href="#/login">{m.action_login()}</a>{/if}
			<FullScreen />
			<SettingsButton main={account.user ? [{ text: m.action_zip(), run: () => void save() }] : []} {leaving} />
		</div>
	</header>
	{#if connection}<SharingBar project={connection.id} />{/if}
	{@render children()}
</div>
{#if connection?.info.tasks.length}<TaskNotice tasks={connection.info.tasks} />{/if}

{#if newText !== null && !dialog}
	{const text = $derived(newText)}
	<TaskTextDialog ondone={(append) => void describe(text, append)} onclose={() => (newText = null)} />
{/if}
{#if dialog?.kind === 'replace'}
	{const { files, imported } = $derived(dialog)}
	<ReplaceDialog {files} ondone={(replace) => void add(imported, replace)} onclose={close} />
{:else if dialog?.kind === 'history' && connection}
	<History {connection} onclose={close} />
{:else if dialog?.kind === 'due' && work}
	<Dialog title={m.task_edit_time()} onclose={close}>
		<p>{dueText}</p>
		<p>{work.over ? m.task_after() : work.due ? m.task_before() : m.task_no_end()}</p>
	</Dialog>
{:else if dialog?.kind === 'invite' && connection}
	<InviteDialog project={connection.id} {team} onclose={close} />
{:else if dialog?.kind === 'solution' && teaches}
	<SolutionDialog task={teaches} {name} candidates={dialog.candidates} before={opened.flushed} ondone={(solution) => goto(`#/s/${solution}`)} onclose={close} />
{:else if dialog?.kind === 'view-solution'}
	<SolutionView texts={dialog.texts} mine={(path) => project.text(path)?.toString() ?? ''} onclose={close} />
{:else if dialog?.kind === 'rename-project'}
	<NameDialog title={m.project_rename()} current={name} action={m.action_rename()} ondone={(name) => (project.name = name)} onclose={close} />
{/if}

<style>
	/* So that one sees at once in which of the two one is. */
	.python {
		--accent: var(--python);
		--selection: light-dark(#cdeedd, #245240);
	}
	/* What is above and below the code takes little of its height. */
	.workspace {
		--gap: 10px;
		/* The buttons in the header, the bars above the parts, and the buttons in those. */
		--control: 40px;
		--bar: 38px;
		--small: 30px;
		display: flex;
		height: 100dvh;
		padding: var(--gap);
		flex-direction: column;
		gap: var(--gap);
		background: radial-gradient(circle, var(--dot) 1.3px, transparent 1.6px) 0 0 / 24px 24px var(--bg);
	}
	/* Fingers need more. */
	@media (pointer: coarse) {
		.workspace {
			--control: 44px;
			--bar: 46px;
			--small: 34px;
		}
	}
	.workspace :global(.button.small) {
		min-height: var(--small);
		padding: 0 10px;
		border-radius: 8px;
		font-size: 14px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--gap);
	}
	header :global(.button) {
		min-height: var(--control);
	}
	header :global(.button:not(.bug)) {
		padding: 0 12px;
	}
	header :global(.button) {
		font-size: 15px;
	}
	header .card {
		border-radius: 16px;
	}	.project {
		position: relative;
		display: flex;
		max-width: 100%;
		align-items: center;
		gap: 6px;
		padding: 4px 14px 4px 8px;
		overflow: hidden;
	}	.project > a {
		display: inline-flex;
		width: 42px;
		height: var(--control);
		flex: none;
		align-items: center;
		justify-content: center;
	}	.project > .back {
		width: 36px;
		margin-right: 4px;
		border-radius: 10px;
		color: var(--muted);
	}	.project > .back:hover {
		background: var(--hover);
		color: var(--ink);
	}	.project > div {
		min-width: 150px;
	}	h1 {
		font-size: 18px;
		line-height: 22px;
	}	h1 button {
		max-width: 320px;
		padding: 0;
		overflow: hidden;
		border: 0;
		background: transparent;
		font-weight: 700;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}	h1 button:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}	.project span {
		display: block;
		color: var(--muted);
		font-size: 14px;
		line-height: 18px;
	}	.project [data-usual]::after {
		display: block;
		height: 0;
		overflow: hidden;
		content: attr(data-usual);
		visibility: hidden;
		white-space: pre;
	}	/* Each kind has its colour, so that one sees at once where one is. */
	.origin {
		--color: var(--muted);
		max-width: 220px;
		flex: 0 1 auto;
		margin-left: 10px;
		padding: 2px 12px;
		overflow: hidden;
		border-left: 4px solid var(--color);
		border-radius: 8px;
		background: color-mix(in srgb, var(--color) 13%, transparent);
	}	.origin :is(strong, span) {
		display: block;
		overflow: hidden;
		color: var(--ink);
		font-size: 14px;
		line-height: 18px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}	.due {
		--color: var(--accent);
		flex-shrink: 0;
		border-width: 0 0 0 4px;
		text-align: left;
		cursor: pointer;
	}	.due:hover {
		background: color-mix(in srgb, var(--color) 24%, transparent);
	}	.origin.template {
		--color: light-dark(#a86a00, #ffc861);
	}	.origin.solution {
		--color: light-dark(#8a2f8f, #e5a6e8);
	}	.origin.own {
		--color: light-dark(#1f47d6, #9db5ff);
	}	.origin:is(.student, .shared) {
		--color: light-dark(#b3261e, #ffb1a6);
	}	.project .failed {
		color: var(--error);
	}	progress {
		position: absolute;
		right: 0;
		bottom: 0;
		left: 0;
		width: 100%;
		height: 4px;
		border: 0;
		background: var(--line);
		appearance: none;
	}
	progress::-webkit-progress-bar {
		background: var(--line);
	}
	progress::-webkit-progress-value {
		background: var(--accent);
	}
	progress::-moz-progress-bar {
		background: var(--accent);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 4px;
	}	.space {
		flex: 1;
	}	h1 {
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* One line, as long as the name of the project has some room. */
	@media (min-width: 1240px) {
		header {
			flex-wrap: nowrap;
		}
		.bar {
			flex: none;
			flex-wrap: nowrap;
		}
		.project {
			min-width: 200px;
		}
		.project > div {
			min-width: 90px;
		}
		.project > div > span {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
	/* There it is just enough for all of it. */
	@media (min-width: 1240px) and (max-width: 1400px) {
		header :global(.button:not(.bug)) {
			padding: 0 9px;
		}
		.project {
			gap: 4px;
			padding-right: 8px;
		}
		.origin {
			margin-left: 4px;
			padding: 2px 8px;
		}
	}
	@media (max-width: 900px) {
		.workspace {
			height: auto;
			min-height: 100dvh;
		}
	}
</style>
