<script lang="ts">
	import { asset } from '$app/paths';
	import { onDestroy, type ComponentProps } from 'svelte';
	import { className, template, type Kind } from '../java/source';
	import { m } from '../paraglide/messages';
	import type { Imported, Position } from '../project/bluej';
	import { explainImportError, importNotes, readChosen, type Chosen } from '../project/import';
	import { fileName, type Project } from '../project/project';
	import { account } from '../account/user.svelte';
	import type { CopyTask } from '../account/task.svelte';
	import { listProjects, type ServerEntry } from '../account/projects';
	import type { Connection } from '../account/connection.svelte';
	import { goto } from '$app/navigation';
	import { api, ApiError, explain } from '../account/api';
	import { Workspace, type BenchObject, type Call } from '../workspace.svelte';
	import { contextMenu } from './contextMenu';
	import Bench from './Bench.svelte';
	import CallDialog from './CallDialog.svelte';
	import ClassDialog from './ClassDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DebugPanel from './DebugPanel.svelte';
	import Bug from './icons/Bug.svelte';
	import CloseIcon from './icons/Close.svelte';
	import Diagram from './Diagram.svelte';
	import DropArea from './DropArea.svelte';
	import Editor from './Editor.svelte';
	import History from './History.svelte';
	import Inspector from './Inspector.svelte';
	import InviteDialog from './InviteDialog.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import ProjectFiles from './ProjectFiles.svelte';
	import NameDialog from './NameDialog.svelte';
	import SolutionDialog from './SolutionDialog.svelte';
	import SolutionView from './SolutionView.svelte';
	import ReplaceDialog from './ReplaceDialog.svelte';
	import Output from './Output.svelte';
	import SharingBar from './SharingBar.svelte';
	import SettingsButton from './SettingsButton.svelte';
	import Splitter, { storedShare } from './Splitter.svelte';
	import TaskPanel from './TaskPanel.svelte';
	import TeachPanel from './TeachPanel.svelte';

	/**
	 * connection: for a project on the server; task: if it is a copy of one.
	 * solution: that of a task, which can be tried out, but not changed.
	 */
	let { project, connection, task, solution }: { project: Project; connection?: Connection; task?: CopyTask; solution?: { copy: string | null; compare: () => Promise<void> } } = $props();
	// svelte-ignore state_referenced_locally
	const workspace = new Workspace(project, {
		// Students see the tests of a task, but never write any.
		mayTest: account.isTeacher && !solution && (!connection || (!!connection.info.task && connection.info.kind !== 'copy')),
		assigned: task,
		// Without a connection, the server makes a version later.
		oncompiled: () => void saveVersion('compiled').catch(console.warn)
	});
	const canRename = $derived(connection ? (connection.info.kind === 'private' && connection.info.mine) || (connection.info.kind === 'template' && account.isTeacher) : !solution);
	const mayChange = $derived(connection ? connection.info.mayWrite : !solution);
	const mine = $derived(!connection || connection.info.mine);
	/** In a software project, all who work on it test it. */
	const team = $derived(!!task?.info.team);
	const mayRunTests = $derived(mine || (team && !account.isTeacher));
	/** The task that a teacher prepares here: in the project itself or in its solution. */
	const teaches = $derived(account.isTeacher && connection && connection.info.kind !== 'copy' ? connection.info.task : null);
	const isSolution = $derived(connection?.info.kind === 'solution');
	const back = $derived.by(() => {
		if (solution) return account.isTeacher ? '#/tasks' : '#/';
		if (!connection) return '#/';
		const { kind, task, mine } = connection.info;
		// From their own copy, teachers go back to the course, as students do.
		if (account.isTeacher && kind === 'copy' && mine) return '#/tasks';
		if (account.isTeacher) return task && (kind === 'copy' || kind === 'template' || !mine) ? `#/tasks/${task}` : '#/';
		return kind === 'copy' ? '#/' : '#/projects';
	});
	/** Students have nothing to read there without a text, unless the teacher has changed a file that they have, too. */
	const hasTask = $derived(!!task && (account.isTeacher || !!task.info.text.trim() || task.info.conflicts.length > 0));
	// svelte-ignore state_referenced_locally
	let left = $state<'task' | 'diagram'>(hasTask ? 'task' : 'diagram');
	/** A run to look at comes to the front; the others are a click away. */
	let debugging = $state(false);
	$effect(() => {
		debugging = !!workspace.debug;
	});
	const part = $derived(workspace.debug && debugging ? 'debugger' : left);
	function show(part: 'task' | 'diagram') {
		left = part;
		debugging = false;
	}
	onDestroy(() => workspace.close());

	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<
		{ kind: 'new-class'; near?: Position } | { kind: 'replace'; files: string[]; imported: Imported } | { kind: 'rename-class' | 'delete-class' | 'rename-file' | 'delete-file'; path: string } | { kind: 'call'; call: Call } | { kind: 'rename-project' | 'history' | 'invite' } | { kind: 'solution'; candidates: ServerEntry[] } | { kind: 'view-solution'; texts: Record<string, string> } | null
	>(null);
	const close = () => (dialog = null);
	let editor: Editor;
	let diagram = $state<Diagram>();
	/** Which class is to inherit, while an arrow for that is drawn. */
	let linking = $state.raw<ComponentProps<typeof Diagram>['linking']>(null);

	/** How much of the width the left part has, and of the height the code. */
	let leftShare = $state(storedShare('left'));
	let codeShare = $state(storedShare('code'));

	/** The windows with the fields of objects. They close with their objects. */
	let inspected = $state.raw<{ object: BenchObject; anchor: HTMLElement; level: number }[]>([]);
	const inspectors = $derived(inspected.filter(({ object }) => workspace.bench.includes(object)));
	let level = 0;
	function inspect(object: BenchObject, anchor: HTMLElement) {
		if (inspectors.some((i) => i.object === object)) toFront(object);
		else inspected = [...inspectors, { object, anchor, level: ++level }];
	}
	function toFront(object: BenchObject) {
		if (inspected.some((i) => i.object === object && i.level < level)) {
			level++;
			inspected = inspected.map((i) => (i.object === object ? { ...i, level } : i));
		}
	}

	/** Not for calls that are over at once, or the button would flicker. */
	let stoppable = $state(false);
	$effect(() => {
		if (!workspace.canStop) return void (stoppable = false);
		const timer = setTimeout(() => (stoppable = true), 200);
		return () => clearTimeout(timer);
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') linking = null;
		if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
		const key = e.key.toLowerCase();
		if (key === 's' && !e.shiftKey) {
			// Never the page itself, as the browser would.
			e.preventDefault();
			if (!dialog && !e.repeat) saveVersion('saved').catch((error) => workspace.note('error', explain(error)));
			return;
		}
		if (dialog) return;
		if (key === 'i' && e.shiftKey && !mayChange) return;
		if (key === 'k' && !e.shiftKey) void workspace.compile();
		else if (key === 'i' && e.shiftKey) editor.format();
		else return;
		// Otherwise the browser would open its search or its developer tools.
		e.preventDefault();
	}

	/** What to look at: a run of main, or what the user calls by hand. */
	function openDebugMenu(anchor: HTMLElement) {
		const on = workspace.debugCalls;
		menu = {
			label: m.debug_title(),
			anchor,
			main: [
				...(workspace.hasMain ? [{ text: m.debug_main(), run: () => void workspace.run(undefined, { debug: true }) }] : []),
				{ text: on ? m.debug_calls_off() : workspace.debugLosesObjects ? m.debug_calls_on_objects() : m.debug_calls_on(), run: () => void workspace.setDebugCalls(!on) }
			]
		};
	}
	/** For what is no class; those have theirs in the diagram. */
	function openFileMenu(path: string, anchor: HTMLElement) {
		menu = {
			label: m.file_menu({ name: path }),
			anchor,
			main: [
				{ text: m.action_rename(), run: () => (dialog = { kind: 'rename-file', path }) },
				{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete-file', path }) }
			]
		};
	}
	const fileProblems = { invalid: m.file_name_invalid, sort: m.file_name_sort, taken: m.file_name_taken };

	function call(call: Call) {
		// For a new object, at least its name can be chosen.
		if (call.kind === 'new' || call.member.parameters.length) dialog = { kind: 'call', call };
		else void workspace.call(call, [], []);
	}

	function createClass(name: string, kind: Kind | 'test', near?: Position) {
		const path = `${name}.java`;
		const place = diagram?.freePlace(name, near);
		project.addText(path, template(name, kind), place);
		workspace.active = path;
		// Where it is full, the new class is further off.
		if (!place) void diagram?.showAll();
	}

	async function add(imported: Imported, replace: boolean) {
		const added = workspace.add(imported, replace);
		void diagram?.showAll();
		await added;
	}
	/** Another project, dropped here, comes into this one. */
	async function dropped(chosen: Promise<Chosen[]>) {
		if (dialog) return void chosen.catch(() => {});
		let files: Chosen[] = [];
		try {
			files = await chosen;
			if (!files.length) return;
			const { imported, ...left } = await readChosen(files, !!workspace.options.mayTest);
			if (connection) {
				// The server takes 48 MB.
				const size = [...project.texts(), ...project.binaries(), ...imported.texts, ...imported.binaries].reduce((sum, [, content]) => sum + content.length, 0);
				if (size > 40 * 1024 * 1024) return workspace.note('error', m.error_too_large());
			}
			const notes = importNotes(left);
			if (notes) workspace.note('error', notes);
			const conflicts = project.conflicts(imported);
			if (conflicts.length) dialog = { kind: 'replace', files: conflicts, imported };
			else await add(imported, false);
		} catch (error) {
			workspace.note('error', explainImportError(error, files));
		}
	}

	let picker: HTMLInputElement;

	/** The server has to have the project before it makes something of it. */
	async function flushed() {
		if (!(await connection!.flush())) throw new ApiError('offline');
	}

	/** Shown for a moment after a version was saved. */
	let versionSaved = $state(false);
	let versionTimer: ReturnType<typeof setTimeout>;
	onDestroy(() => clearTimeout(versionTimer));
	/** Without an account there is no history, and everything is saved anyway. */
	async function saveVersion(kind: 'saved' | 'compiled') {
		if (!connection?.info.mayWrite) return;
		await flushed();
		await api('POST', `projects/${connection.id}/versions`, { kind, label: '' });
		versionSaved = true;
		clearTimeout(versionTimer);
		versionTimer = setTimeout(() => (versionSaved = false), 3000);
	}

	/** As a project to try out. Only who looks at the copy of somebody else, as teachers do, stays there. */
	async function viewSolution() {
		if (mine || !account.isTeacher) return void goto(`#/tasks/${task!.info.task}/solution`);
		try {
			dialog = { kind: 'view-solution', texts: await api<Record<string, string>>('GET', `projects/${connection!.id}/solution`) };
		} catch (error) {
			workspace.note('error', explain(error));
		}
	}

	async function newSolution() {
		try {
			// Of a private project, it becomes the solution itself; a course gets a copy.
			const candidates = mine || connection!.info.kind === 'template' ? (await listProjects()).projects.filter((p) => p.task && p.id !== connection!.id && !p.solution) : [];
			dialog = { kind: 'solution', candidates };
		} catch (error) {
			workspace.note('error', explain(error));
		}
	}

	async function save() {
		const data = await project.toZip();
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' }));
		link.download = `${fileName(workspace.name)}.zip`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
	}

	/** Without the project, which can only be open with a login. */
	async function leaving() {
		await connection?.flush();
		await goto('#/');
	}
	const status = $derived.by(() => {
		const { runtime } = workspace;
		if (versionSaved) return m.project_saved_version();
		if (runtime.state === 'loading') return m.runtime_loading({ percent: Math.round(runtime.share * 100) });
		if (runtime.state === 'starting') return m.runtime_starting();
		if (runtime.state === 'failed') return crossOriginIsolated ? m.runtime_failed() : m.runtime_unsupported();
		if (workspace.compiling) return m.runtime_compiling();
		if (workspace.running) return m.runtime_running();
		if (solution) return m.solution_look();
		if (!connection) return m.project_saved();
		if (connection.state === 'connecting') return connection.blocked ? m.project_blocked_open() : m.project_offline();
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

<svelte:head><title>{workspace.name} – Brownie</title></svelte:head>
<svelte:window {onpagehide} {onpageshow} {onkeydown} {onbeforeunload} />

{#if mayChange}<DropArea text={m.project_drop()} ondropped={(files) => void dropped(files)} />{/if}
<input
	type="file"
	accept=".zip,.jar,.java,.bluej,.txt"
	multiple
	hidden
	bind:this={picker}
	onchange={() => {
		void dropped(Promise.resolve([...(picker.files ?? [])].map((file) => ({ path: file.name, file }))));
		picker.value = '';
	}}
/>
<div class="workspace">
	<header>
		<div class="card project">
			<a href={back} aria-label={back.startsWith('#/tasks/') ? m.task_back() : m.app_overview()}><img src={asset('logo.webp')} alt="" width="38" height="38" /></a>
			<a class="back" href={back} aria-label={m.action_back()} title={m.action_back()}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M15.5 9H3M8 3.5 2.5 9 8 14.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
			<div>
				<h1>
					{#if canRename}<button type="button" title={m.project_rename()} onclick={() => (dialog = { kind: 'rename-project' })}>{workspace.name}</button>
					{:else if solution}{workspace.name} ({m.task_solution()})
					{:else if isSolution}{connection!.info.name} ({m.task_solution()})
					{:else if mine}{workspace.name}
					{:else}{connection!.info.owner}: {workspace.name}{/if}
				</h1>
				<span role="status" class={{ failed: workspace.runtime.state === 'failed' }}>{status}</span>
			</div>
			{#if workspace.runtime.state === 'loading'}<progress max="1" value={workspace.runtime.share} aria-label={status}></progress>{/if}
			{#if workspace.runtime.state === 'failed'}<button type="button" class="button" onclick={() => location.reload()}>{m.action_retry()}</button>{/if}
		</div>
		<div class="card bar">
			<button type="button" class="button primary" title={m.action_compile_title()} disabled={!workspace.ready || workspace.compiling} onclick={() => void workspace.compile()}>{m.action_compile()}</button>
			{#if workspace.hasMain}<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.run()}>{m.action_run()}</button>{/if}
			{#if workspace.sources.size}<button type="button" class={['button plain bug', { on: workspace.debugCalls }]} aria-label={m.debug_title()} title={workspace.debugCalls ? m.debug_calls_active() : m.debug_run_title()} aria-haspopup="menu" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={(e) => openDebugMenu(e.currentTarget)}><Bug /></button>{/if}
			{#if workspace.hasTests && mayRunTests}<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.test()}>{m.action_test()}</button>{/if}
			{#if stoppable}<button type="button" class="button plain stop" onclick={() => void workspace.stop()}>{m.action_stop()}</button>{/if}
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
				<button type="button" class="button plain" onclick={() => solution.compare().catch((error) => workspace.note('error', explain(error)))}>{m.solution_compare()}</button>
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
	<main>
		<!-- Where the windows of Java programs go: over everything but the header. -->
		<div class="windows" {@attach (area) => void workspace.start(area)}></div>
		<div class={['left', { sized: leftShare !== null }]} style:--share={leftShare}>
			<div class="card title">
				{#if hasTask || teaches || workspace.debug}
					<nav aria-label={hasTask || teaches ? m.task_title() : m.diagram_title()}>
						{#if hasTask || teaches}<button type="button" aria-current={part === 'task' ? 'true' : undefined} onclick={() => (show('task'), (linking = null))}>{m.task_title()}</button>{/if}
						<button type="button" aria-current={part === 'diagram' ? 'true' : undefined} onclick={() => show('diagram')}>{m.diagram_title()}</button>
						{#if workspace.debug}<button type="button" aria-current={part === 'debugger' ? 'true' : undefined} onclick={() => ((debugging = true), (linking = null))}>{m.debug_title()}</button>{/if}
					</nav>
				{:else}<h2>{m.diagram_title()}</h2>{/if}
				{#if part === 'debugger'}<button type="button" class="button plain small" aria-label={m.debug_close()} title={m.debug_close()} onclick={() => workspace.closeDebugger()}><CloseIcon /></button>
				{:else if mayChange}<span class="actions">
					<button type="button" class="button plain small new" onclick={() => (dialog = { kind: 'new-class' })}>{m.class_new()}</button>
					<button
						type="button"
						class="button plain small new inherit"
						aria-label={m.inherit_title()}
						title={m.inherit_title()}
						aria-pressed={!!linking}
						disabled={workspace.sources.size < 2}
						onclick={(e) => {
							show('diagram');
							// With the keyboard, there is no place of the mouse.
							linking = linking ? null : { from: null, mouse: e.detail ? { x: e.clientX, y: e.clientY } : undefined };
						}}
					>
						<svg width="30" height="16" viewBox="0 0 30 16" aria-hidden="true"><path d="M1 8H16M16 1.500 28 8 16 14.500Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /></svg>
					</button>
				</span>{/if}
			</div>
			{#if workspace.debug && part === 'debugger'}
				<DebugPanel {workspace} debug={workspace.debug} />
			{:else if task && hasTask && left === 'task'}
				<TaskPanel {task} />
			{:else if teaches && left === 'task'}
				<TeachPanel task={teaches} before={flushed} doc={project.doc} />
			{:else}
				<Diagram
					bind:this={diagram}
					bind:linking
					fixed={!mayChange}
					create={(near) => (dialog = { kind: 'new-class', near })}
					{workspace}
					{call}
					openMenu={(content) => (menu = content)}
					rename={(path) => (dialog = { kind: 'rename-class', path })}
					remove={(path) => (dialog = { kind: 'delete-class', path })}
				/>
				<ProjectFiles {workspace} open={mayChange ? openFileMenu : undefined} remove={mayChange ? (path) => (dialog = { kind: 'delete-file', path }) : undefined} />
			{/if}
			{#if part !== 'debugger' || workspace.debugCalls || workspace.bench.length}<Bench {workspace} {call} openMenu={(content) => (menu = content)} {inspect} />{/if}
		</div>
		<Splitter name="left" label={m.split_left()} upright bind:share={leftShare} min={[280, 380]} />
		<div class="right">
			<div class={['card code', { sized: codeShare !== null }]} style:--share={codeShare}>
				<div class="files">
					<nav aria-label={m.editor_files()}>
					{#each tabs as path (path)}
						<button type="button" aria-current={workspace.active === path ? 'true' : undefined} onclick={() => (workspace.active = path)} {@attach !path.endsWith('.java') && mayChange && contextMenu((anchor) => openFileMenu(path, anchor))}>{path.endsWith('.java') ? className(path) : path}</button>
					{/each}
					</nav>
					{#if mayChange}<button type="button" class="button plain small" title={m.editor_format_title()} disabled={!workspace.active?.endsWith('.java')} onclick={() => editor.format()}>{m.editor_format()}</button>{/if}
				</div>
				<Editor {workspace} fixed={!mayChange} awareness={connection?.awareness} bind:this={editor} />
			</div>
			<Splitter name="code" label={m.split_code()} bind:share={codeShare} min={[130, 150]} />
			<Output {workspace} hiddenTests={task?.info.hidden} />
		</div>
	</main>
</div>

<div class="inspectors">
	{#each inspectors as { object, anchor, level } (object)}
		<Inspector {workspace} {object} {anchor} {level} onfront={() => toFront(object)} onclose={() => (inspected = inspected.filter((i) => i.object !== object))} />
	{/each}
</div>
{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new-class'}
	{const { near } = $derived(dialog)}
	<ClassDialog tests={workspace.options.mayTest} problemWith={(name) => workspace.nameProblem(name)} ondone={(name, kind) => createClass(name, kind, near)} onclose={close} />
{:else if dialog?.kind === 'replace'}
	{const { files, imported } = $derived(dialog)}
	<ReplaceDialog {files} ondone={(replace) => void add(imported, replace)} onclose={close} />
{:else if dialog?.kind === 'rename-class'}
	{const path = $derived(dialog.path)}
	<ClassDialog current={className(path)} problemWith={(name) => workspace.nameProblem(name, path)} ondone={(name) => (workspace.active = project.renameClass(path, name))} onclose={close} />
{:else if dialog?.kind === 'delete-class'}
	{const path = $derived(dialog.path)}
	<ConfirmDialog title={m.class_delete()} text={m.class_delete_text({ name: className(path) })} onconfirm={() => project.remove(path)} onclose={close} />
{:else if dialog?.kind === 'rename-file'}
	{const path = $derived(dialog.path)}
	<NameDialog
		title={m.file_rename()}
		label={m.file_name()}
		current={path.slice(path.lastIndexOf('/') + 1)}
		action={m.action_rename()}
		problemWith={(name) => {
			const problem = workspace.fileNameProblem(path, name);
			return problem ? fileProblems[problem]() : '';
		}}
		ondone={(name) => void workspace.renameFile(path, name)}
		onclose={close}
	/>
{:else if dialog?.kind === 'delete-file'}
	{const path = $derived(dialog.path)}
	<ConfirmDialog title={m.file_delete()} text={m.file_delete_text({ name: path })} onconfirm={() => void workspace.removeFile(path)} onclose={close} />
{:else if dialog?.kind === 'call'}
	<CallDialog {workspace} call={dialog.call} onclose={close} />
{:else if dialog?.kind === 'history' && connection}
	<History {connection} onclose={close} />
{:else if dialog?.kind === 'invite' && connection}
	<InviteDialog project={connection.id} {team} onclose={close} />
{:else if dialog?.kind === 'solution' && teaches}
	<SolutionDialog task={teaches} name={workspace.name} candidates={dialog.candidates} before={flushed} ondone={(solution) => goto(`#/s/${solution}`)} onclose={close} />
{:else if dialog?.kind === 'view-solution'}
	<SolutionView texts={dialog.texts} mine={(path) => project.text(path)?.toString() ?? ''} onclose={close} />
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
	.project > .back {
		width: 38px;
		margin-right: 4px;
		border-radius: 10px;
		color: var(--muted);
	}
	.project > .back:hover {
		background: var(--hover);
		color: var(--ink);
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
	.bug {
		width: 46px;
		padding: 0;
	}
	.bug.on {
		background: var(--accent);
		color: var(--on-accent);
	}
	.stop {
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
	}
	/* Behind the windows of Java programs. */
	.inspectors {
		position: fixed;
		z-index: 9;
		inset: 0;
		pointer-events: none;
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
	}
	.left {
		flex: 1 1 440px;
		max-width: 640px;
		gap: 14px;
	}
	.left.sized {
		min-width: 280px;
		max-width: none;
		flex: 0 1 calc(var(--share) * 100%);
	}
	.right {
		flex: 2 1 560px;
	}
	.left.sized ~ .right {
		min-width: 380px;
		flex: 1 1 0;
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
		min-height: 46px;
		padding: 0 8px 0 24px;
	}
	h2 {
		font-size: 16px;
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex: none;
		gap: 6px;
	}
	.inherit {
		padding: 0 12px;
	}
	.inherit[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--on-accent);
	}
	.inherit:disabled {
		color: var(--strong);
	}
	.new {
		color: var(--accent);
	}
	.code {
		position: relative;
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow: hidden;
	}
	.code.sized {
		min-height: 130px;
		flex: 0 1 calc(var(--share) * 100%);
	}
	.code.sized ~ :global(section) {
		height: auto;
		min-height: 150px;
		flex: 1 1 0;
	}
	.files {
		display: flex;
		flex: none;
		align-items: center;
		padding-right: 8px;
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
		.right,
		.left.sized,
		.left.sized ~ .right {
			min-width: 0;
			max-width: none;
			flex: none;
		}
		.left :global(.diagram) {
			height: 380px;
			flex: none;
		}
		.code,
		.code.sized {
			height: 65dvh;
			min-height: 380px;
			flex: none;
		}
		.code.sized ~ :global(section) {
			height: 250px;
			flex: none;
		}
	}
</style>
