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
	import { explainImportError, importNotes, readChosen, type Chosen } from '../project/import';
	import { fileName } from '../project/project';
	import DropArea from './DropArea.svelte';
	import History from './History.svelte';
	import InviteDialog from './InviteDialog.svelte';
	import NameDialog from './NameDialog.svelte';
	import ReplaceDialog from './ReplaceDialog.svelte';
	import SettingsButton from './SettingsButton.svelte';
	import SharingBar from './SharingBar.svelte';
	import SolutionDialog from './SolutionDialog.svelte';
	import SolutionView from './SolutionView.svelte';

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
		/** The program would have to end. */
		onleave: () => void;
		actions: Snippet;
		children: Snippet;
	}
	let { opened, name, doing, loading, failed, busy, mayTest = false, note, add, onleave, actions, children }: Props = $props();
	const { project, connection, task, solution, mayChange, canRename, mine, team, teaches, isSolution, origin, back } = $derived(opened);

	let dialog = $state.raw<{ kind: 'replace'; files: string[]; imported: Imported } | { kind: 'rename-project' | 'history' | 'invite' } | { kind: 'solution'; candidates: ServerEntry[] } | { kind: 'view-solution'; texts: Record<string, string> } | null>(null);
	const close = () => (dialog = null);
	/** Whether a dialog is open, here or in what is inside. */
	export const blocked = () => busy || !!dialog;

	function onkeydown(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
		// Never the page itself, as the browser would.
		e.preventDefault();
		if (!blocked() && !e.repeat) opened.saveVersion('saved').catch((error) => note('error', explain(error)));
	}

	/** Another project, dropped here, comes into this one. */
	async function dropped(chosen: Promise<Chosen[]>) {
		if (blocked()) return void chosen.catch(() => {});
		let files: Chosen[] = [];
		try {
			files = await chosen;
			if (!files.length) return;
			const { imported, ...left } = await readChosen(files, mayTest);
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

{#if mayChange}<DropArea text={project.language === 'python' ? m.python_drop() : m.project_drop()} ondropped={(files) => void dropped(files)} />{/if}
<input
	type="file"
	accept={project.language === 'java' ? '.zip,.jar,.java,.bluej,.txt' : undefined}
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
			<a href={back} aria-label={back.startsWith('#/tasks/') ? m.task_back() : m.app_overview()}><img src={asset('logo.webp')} alt="" width="38" height="38" /></a>
			<a class="back" href={back} aria-label={m.action_back()} title={m.action_back()}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M15.5 9H3M8 3.5 2.5 9 8 14.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
			<div>
				<h1>
					{#if canRename}<button type="button" title={m.project_rename()} onclick={() => (dialog = { kind: 'rename-project' })}>{name}</button>
					{:else if isSolution}{connection!.info.name}
					{:else if mine}{name}
					{:else}{connection!.info.owner}: {name}{/if}
				</h1>
				<span role="status" class={{ failed: failed }}>{status}</span>
			</div>
			{#if origin}
				<p class={['origin', origin.kind]} title={origin.course ? m.origin_of({ what: origins[origin.kind](), course: origin.course }) : undefined}>
					<strong>{origins[origin.kind]()}</strong>{' '}{#if origin.course || origin.kind === 'solution'}<span>{origin.course ?? m.origin_private()}</span>{/if}
				</p>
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
			{#if connection?.info.mine && !isSolution && connection.info.kind !== 'template'}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'invite' })}>{team ? m.share_invite_team() : m.share_invite()}</button>{/if}
			{#if connection}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'history' })}>{m.action_history()}</button>{/if}
			{#if !account.user && account.server}<a class="button plain" href="#/login">{m.action_login()}</a>{/if}
			<SettingsButton main={account.user ? [{ text: m.action_zip(), run: () => void save() }] : []} {leaving} />
		</div>
	</header>
	{#if connection}<SharingBar project={connection.id} />{/if}
	{@render children()}
</div>

{#if dialog?.kind === 'replace'}
	{const { files, imported } = $derived(dialog)}
	<ReplaceDialog {files} ondone={(replace) => void add(imported, replace)} onclose={close} />
{:else if dialog?.kind === 'history' && connection}
	<History {connection} onclose={close} />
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
	.workspace {
		display: flex;
		height: 100dvh;
		padding: 14px;
		flex-direction: column;
		gap: 14px;
		background: radial-gradient(circle, var(--dot) 1.3px, transparent 1.6px) 0 0 / 24px 24px var(--bg);
	}	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}	.project {
		position: relative;
		display: flex;
		max-width: 100%;
		align-items: center;
		gap: 6px;
		padding: 5px 18px 5px 8px;
		overflow: hidden;
	}	.project > a {
		display: inline-flex;
		width: 44px;
		height: 44px;
		flex: none;
		align-items: center;
		justify-content: center;
	}	.project > .back {
		width: 38px;
		margin-right: 4px;
		border-radius: 10px;
		color: var(--muted);
	}	.project > .back:hover {
		background: var(--hover);
		color: var(--ink);
	}	.project > div {
		min-width: 190px;
	}	h1 {
		font-size: 18px;
		line-height: 1.3;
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
	}	/* Each kind has its colour, so that one sees at once where one is. */
	.origin {
		--color: var(--muted);
		max-width: 220px;
		flex: 0 1 auto;
		margin-left: 10px;
		padding: 3px 12px;
		overflow: hidden;
		border-left: 4px solid var(--color);
		border-radius: 8px;
		background: color-mix(in srgb, var(--color) 13%, transparent);
		line-height: 1.3;
	}	.origin :is(strong, span) {
		display: block;
		overflow: hidden;
		color: var(--ink);
		font-size: 14px;
		text-overflow: ellipsis;
		white-space: nowrap;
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
		padding: 5px;
	}	.space {
		flex: 1;
	}	h1 {
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}	@media (max-width: 900px) {
		.workspace {
			height: auto;
			min-height: 100dvh;
		}
	}
</style>
