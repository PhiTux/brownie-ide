<script lang="ts">
	import { asset } from '$app/paths';
	import { onDestroy } from 'svelte';
	import { className, template, type Kind } from '../java/source';
	import { m } from '../paraglide/messages';
	import { fileName, type Project } from '../project/project';
	import { account } from '../account/user.svelte';
	import type { CopyTask } from '../account/task.svelte';
	import type { Connection } from '../account/connection.svelte';
	import { Workspace, type BenchObject, type Call } from '../workspace.svelte';
	import Bench from './Bench.svelte';
	import CallDialog from './CallDialog.svelte';
	import ClassDialog from './ClassDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Diagram from './Diagram.svelte';
	import Editor from './Editor.svelte';
	import History from './History.svelte';
	import Inspector from './Inspector.svelte';
	import InviteDialog from './InviteDialog.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import NameDialog from './NameDialog.svelte';
	import Output from './Output.svelte';
	import SharingBar from './SharingBar.svelte';
	import TaskPanel from './TaskPanel.svelte';
	import { theme } from './theme.svelte';

	/** connection: for a project on the server; task: if it is a copy of one. */
	let { project, connection, task }: { project: Project; connection?: Connection; task?: CopyTask } = $props();
	// svelte-ignore state_referenced_locally
	const workspace = new Workspace(project, {
		// Students see the tests of a task, but never write any.
		mayTest: account.isTeacher && (!connection || connection.info.kind === 'solution' || (connection.info.kind === 'private' && connection.info.mine)),
		assigned: task
	});
	const canRename = $derived(!connection || (connection.info.kind === 'private' && connection.info.mine));
	const mine = $derived(!connection || connection.info.mine);
	/** In a software project, all who work on it test it. */
	const team = $derived(!!task?.info.team);
	const mayRunTests = $derived(mine || (team && !account.isTeacher));
	const back = $derived(connection?.info.task && connection.info.kind !== 'copy' ? `#/tasks/${connection.info.task}` : '#/');
	// svelte-ignore state_referenced_locally
	let left = $state<'task' | 'diagram'>(task ? 'task' : 'diagram');
	onDestroy(() => workspace.close());

	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<
		{ kind: 'new-class' } | { kind: 'rename-class' | 'delete-class'; path: string } | { kind: 'call'; call: Call } | { kind: 'inspect'; object: BenchObject } | { kind: 'rename-project' | 'history' | 'invite' } | null
	>(null);
	const close = () => (dialog = null);
	let editor: Editor;

	function onkeydown(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.altKey || dialog) return;
		const key = e.key.toLowerCase();
		if (key === 'k' && !e.shiftKey) void workspace.compile();
		else if (key === 'i' && e.shiftKey) editor.format();
		else return;
		// Otherwise the browser would open its search or its developer tools.
		e.preventDefault();
	}

	function call(call: Call) {
		if (call.member.parameters.length) dialog = { kind: 'call', call };
		else void workspace.call(call, [], []);
	}

	function createClass(name: string, kind: Kind | 'test') {
		const path = `${name}.java`;
		project.addText(path, template(name, kind));
		workspace.active = path;
	}

	async function save() {
		const data = await project.toZip();
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' }));
		link.download = `${fileName(workspace.name)}.zip`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
	}

	const openMore = (anchor: HTMLElement) => {
		menu = {
			label: account.user!.name,
			anchor,
			main: [
				{ text: m.action_zip(), run: () => void save() },
				{ text: theme.dark ? m.action_light() : m.action_dark(), run: theme.toggle }
			]
		};
	};

	const status = $derived.by(() => {
		const { runtime } = workspace;
		if (runtime.state === 'loading') return m.runtime_loading({ percent: Math.round(runtime.share * 100) });
		if (runtime.state === 'starting') return m.runtime_starting();
		if (runtime.state === 'failed') return crossOriginIsolated ? m.runtime_failed() : m.runtime_unsupported();
		if (workspace.compiling) return m.runtime_compiling();
		if (workspace.running) return m.runtime_running();
		if (!connection) return m.project_saved();
		if (connection.state === 'connecting') return m.project_offline();
		return connection.pending ? m.project_saving() : m.project_saved_account();
	});
	const tabs = $derived([...workspace.sources.keys(), ...workspace.textFiles]);

	/** Changes that nobody has yet would be lost. */
	const onbeforeunload = (e: BeforeUnloadEvent) => {
		if (connection?.pending) e.preventDefault();
	};

	// An iPad keeps the memory of pages that were left for a while.
	const onpagehide = () => workspace.close();
	const onpageshow = (e: PageTransitionEvent) => e.persisted && location.reload();
</script>

<svelte:head><title>{workspace.name} – BROWNIE</title></svelte:head>
<svelte:window {onpagehide} {onpageshow} {onkeydown} {onbeforeunload} />

<div class="workspace">
	<header>
		<div class="card project">
			<a href={back} aria-label={back === '#/' ? m.app_overview() : m.task_back()}><img src={asset('logo.webp')} alt="" width="38" height="38" /></a>
			<div>
				<h1>
					{#if canRename}<button type="button" title={m.project_rename()} onclick={() => (dialog = { kind: 'rename-project' })}>{workspace.name}</button>
					{:else if mine}{workspace.name}{connection?.info.kind === 'solution' ? ` (${m.task_solution()})` : connection?.info.kind === 'template' ? ` (${m.task_template()})` : ''}
					{:else}{connection!.info.owner}: {workspace.name}{/if}
				</h1>
				<span role="status" class={{ failed: workspace.runtime.state === 'failed' }}>{status}</span>
			</div>
			{#if workspace.runtime.state === 'loading'}<progress max="1" value={workspace.runtime.share} aria-label={status}></progress>{/if}
			{#if workspace.runtime.state === 'failed'}<button type="button" class="button" onclick={() => location.reload()}>{m.action_retry()}</button>{/if}
		</div>
		<div class="card bar">
			<button type="button" class="button primary" title={m.action_compile_title()} disabled={!workspace.ready || workspace.compiling} onclick={() => void workspace.compile()}>{m.action_compile()}</button>
			<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.run()}>{m.action_run()}</button>
			{#if workspace.hasTests && mayRunTests}<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.test()}>{m.action_test()}</button>{/if}
			<button type="button" class="button plain stop" disabled={!workspace.canStop} onclick={() => void workspace.stop()}>{m.action_stop()}</button>
		</div>
		<span class="space"></span>
		<div class="card bar">
			{#if !account.user}
				<button type="button" class="button plain" onclick={theme.toggle}>{theme.dark ? m.action_light() : m.action_dark()}</button>
				<button type="button" class="button plain" onclick={() => void save()}>{m.action_zip()}</button>
			{/if}
			{#if connection?.info.mine && ['private', 'copy'].includes(connection.info.kind)}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'invite' })}>{team ? m.share_invite_team() : m.share_invite()}</button>{/if}
			{#if connection}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'history' })}>{m.action_history()}</button>{/if}
			{#if account.user}<button type="button" class="button plain person" aria-haspopup="menu" onclick={(e) => openMore(e.currentTarget)}>{account.user.name}</button>{:else if account.server}<a class="button plain" href="#/login">{m.action_login()}</a>{/if}
		</div>
	</header>
	{#if connection}<SharingBar project={connection.id} />{/if}
	<main>
		<!-- Where the windows of Java programs go: over everything but the header. -->
		<div class="windows" {@attach (area) => void workspace.start(area)}></div>
		<div class="left">
			<div class="card title">
				{#if task}
					<nav aria-label={m.task_title()}>
						<button type="button" aria-current={left === 'task' ? 'true' : undefined} onclick={() => (left = 'task')}>{m.task_title()}</button>
						<button type="button" aria-current={left === 'diagram' ? 'true' : undefined} onclick={() => (left = 'diagram')}>{m.diagram_title()}</button>
					</nav>
				{:else}<h2>{m.diagram_title()}</h2>{/if}
				<button type="button" class="button plain new" onclick={() => (dialog = { kind: 'new-class' })}>{m.class_new()}</button>
			</div>
			{#if task && left === 'task'}
				<TaskPanel {task} />
			{:else}
				<Diagram
					{workspace}
					{call}
					openMenu={(content) => (menu = content)}
					rename={(path) => (dialog = { kind: 'rename-class', path })}
					remove={(path) => (dialog = { kind: 'delete-class', path })}
				/>
			{/if}
			<Bench {workspace} {call} openMenu={(content) => (menu = content)} inspect={(object) => (dialog = { kind: 'inspect', object })} />
		</div>
		<div class="right">
			<div class="card code">
				<div class="files">
					<nav aria-label={m.editor_files()}>
					{#each tabs as path (path)}
						<button type="button" aria-current={workspace.active === path ? 'true' : undefined} onclick={() => (workspace.active = path)}>{path.endsWith('.java') ? className(path) : path}</button>
					{/each}
					</nav>
					<button type="button" class="button plain" title={m.editor_format_title()} disabled={!workspace.active?.endsWith('.java')} onclick={() => editor.format()}>{m.editor_format()}</button>
				</div>
				<Editor {workspace} awareness={connection?.awareness} bind:this={editor} />
			</div>
			<Output {workspace} hiddenTests={task?.info.hidden} />
		</div>
	</main>
</div>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new-class'}
	<ClassDialog tests={workspace.options.mayTest} problemWith={(name) => workspace.nameProblem(name)} ondone={createClass} onclose={close} />
{:else if dialog?.kind === 'rename-class'}
	{const path = $derived(dialog.path)}
	<ClassDialog current={className(path)} problemWith={(name) => workspace.nameProblem(name, path)} ondone={(name) => (workspace.active = project.renameClass(path, name))} onclose={close} />
{:else if dialog?.kind === 'delete-class'}
	{const path = $derived(dialog.path)}
	<ConfirmDialog title={m.class_delete()} text={m.class_delete_text({ name: className(path) })} onconfirm={() => project.remove(path)} onclose={close} />
{:else if dialog?.kind === 'call'}
	<CallDialog {workspace} call={dialog.call} onclose={close} />
{:else if dialog?.kind === 'inspect'}
	<Inspector {workspace} object={dialog.object} onclose={close} />
{:else if dialog?.kind === 'history' && connection}
	<History {connection} onclose={close} />
{:else if dialog?.kind === 'invite' && connection}
	<InviteDialog project={connection.id} {team} onclose={close} />
{:else if dialog?.kind === 'rename-project'}
	<NameDialog title={m.project_rename()} current={workspace.name} action={m.action_rename()} ondone={(name) => (project.name = name)} onclose={close} />
{/if}

<style>
	.workspace {
		display: flex;
		height: 100dvh;
		padding: 14px;
		flex-direction: column;
		gap: 14px;
		background: radial-gradient(circle, var(--dot) 1.3px, transparent 1.6px) 0 0 / 24px 24px var(--bg);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.project {
		position: relative;
		display: flex;
		max-width: 100%;
		align-items: center;
		gap: 6px;
		padding: 5px 18px 5px 8px;
		overflow: hidden;
	}
	.project > a {
		display: inline-flex;
		width: 44px;
		height: 44px;
		flex: none;
		align-items: center;
		justify-content: center;
	}
	.project > div {
		min-width: 190px;
	}
	h1 {
		font-size: 18px;
		line-height: 1.3;
	}
	h1 button {
		max-width: 320px;
		padding: 0;
		overflow: hidden;
		border: 0;
		background: transparent;
		font-weight: 700;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}
	h1 button:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.project span {
		display: block;
		color: var(--muted);
		font-size: 14px;
	}
	.project .failed {
		color: var(--error);
	}
	progress {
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
	}
	.person {
		font-weight: 400;
	}
	.stop:not(:disabled) {
		color: var(--error);
	}
	.space {
		flex: 1;
	}
	main {
		position: relative;
		display: flex;
		min-height: 0;
		flex: 1;
		gap: 14px;
	}
	.windows {
		position: absolute;
		z-index: 10;
		inset: 0;
		pointer-events: none;
	}
	.left,
	.right {
		display: flex;
		min-width: 0;
		min-height: 0;
		flex-direction: column;
		gap: 14px;
	}
	.left {
		flex: 1 1 440px;
		max-width: 640px;
	}
	.right {
		flex: 2 1 560px;
	}
	h1 {
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title nav {
		margin-left: -18px;
		padding: 0;
	}
	.title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 1px 6px 1px 24px;
	}
	h2 {
		font-size: 16px;
		font-weight: 600;
	}
	.new {
		color: var(--accent);
	}
	.code {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow: hidden;
	}
	.files {
		display: flex;
		flex: none;
		align-items: flex-start;
		padding-right: 6px;
		border-bottom: 1px solid var(--line);
	}
	nav {
		display: flex;
		max-height: 100px;
		flex: 1;
		flex-wrap: wrap;
		padding: 0 8px;
		overflow: auto;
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
	@media (max-width: 900px) {
		.workspace {
			height: auto;
			min-height: 100dvh;
		}
		main {
			flex-direction: column;
		}
		.windows {
			position: fixed;
		}
		.left,
		.right {
			max-width: none;
			flex: none;
		}
		.left :global(.diagram) {
			height: 380px;
			flex: none;
		}
		.code {
			height: 65dvh;
			min-height: 380px;
			flex: none;
		}
	}
</style>
