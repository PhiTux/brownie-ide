<script lang="ts">
	import { onDestroy, type ComponentProps } from 'svelte';
	import { className, template, type Kind } from '../java/source';
	import { m } from '../paraglide/messages';
	import type { Imported, Position } from '../project/bluej';
	import type { Opened } from '../opened.svelte';
	import { account } from '../account/user.svelte';
	import { Workspace, type BenchObject, type Call } from '../workspace.svelte';
	import { contextMenu } from './contextMenu';
	import { javaCode } from './java';
	import Bench from './Bench.svelte';
	import CallDialog from './CallDialog.svelte';
	import ClassDialog from './ClassDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { debugLive } from '../debugger.svelte';
	import DebugPanel from './DebugPanel.svelte';
	import Bug from './icons/Bug.svelte';
	import CloseIcon from './icons/Close.svelte';
	import Diagram from './Diagram.svelte';
	import Editor from './Editor.svelte';
	import Inspector from './Inspector.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import ProjectFiles from './ProjectFiles.svelte';
	import NameDialog from './NameDialog.svelte';
	import ProjectFrame from './ProjectFrame.svelte';
	import Output from './Output.svelte';
	import Splitter, { storedShare } from './Splitter.svelte';
	import TaskPanel from './TaskPanel.svelte';
	import TeachPanel from './TeachPanel.svelte';

	/** A project in Java: with its classes in a diagram, and objects of them. */
	let { opened }: { opened: Opened } = $props();
	const { project, connection, task } = $derived(opened);
	// svelte-ignore state_referenced_locally
	const workspace = new Workspace(project, {
		// Students see the tests of a task, but never write any.
		mayTest: account.isTeacher && !opened.solution && (!connection || (!!connection.info.task && connection.info.kind !== 'copy')),
		assigned: task,
		// Without a connection, the server makes a version later.
		oncompiled: () => void opened.saveVersion('compiled').catch(console.warn)
	});
	const { mayChange, mine, team, teaches, hasTask } = $derived(opened);
	const mayRunTests = $derived(mine || (team && !account.isTeacher));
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
		{ kind: 'new-class'; near?: Position } | { kind: 'rename-class' | 'delete-class' | 'rename-file' | 'delete-file'; path: string } | { kind: 'call'; call: Call } | null
	>(null);
	const close = () => (dialog = null);
	let frame: ProjectFrame;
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
		if (e.key === 'Escape' && linking) {
			linking = null;
			e.preventDefault();
		}
		if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
		const key = e.key.toLowerCase();
		if (frame.blocked()) return;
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
			buttons: true,
			main: [
				...(workspace.hasMain ? [{ text: m.debug_main(), run: () => void workspace.run(undefined, { debug: true }) }] : []),
				{ text: on ? m.debug_calls_off() : workspace.debugLosesObjects ? m.debug_calls_on_objects() : m.debug_calls_on(), run: () => void workspace.setDebugCalls(!on) }
			],
			choices: [
				{
					title: m.debug_way(),
					options: [
						{ value: 'whole', text: m.debug_way_whole() },
						{ value: 'live', text: m.debug_way_live() }
					],
					get current() {
						return debugLive.on ? 'live' : 'whole';
					},
					choose: (value: string) => (debugLive.on = value === 'live')
				}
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
	const doing = $derived.by(() => {
		const { runtime } = workspace;
		if (runtime.state === 'loading') return m.runtime_loading({ percent: Math.round(runtime.share * 100) });
		if (runtime.state === 'starting') return m.runtime_starting();
		if (runtime.state === 'failed') return crossOriginIsolated ? m.runtime_failed() : m.runtime_unsupported();
		if (workspace.compiling) return m.runtime_compiling();
		if (workspace.waiting) return m.python_waiting();
		if (workspace.debug?.live === 'paused') return m.debug_waiting();
		return workspace.running ? m.runtime_running() : null;
	});
	const titleOf = (path: string) => (path.endsWith('.java') ? className(path) : path);
</script>

<svelte:window {onkeydown} />

<ProjectFrame
	bind:this={frame}
	{opened}
	name={workspace.name}
	{doing}
	loading={workspace.runtime.state === 'loading' ? workspace.runtime.share : null}
	failed={workspace.runtime.state === 'failed'}
	busy={!!dialog}
	mayTest={!!workspace.options.mayTest}
	note={(kind, text) => workspace.note(kind, text)}
	{add}
	showTask={() => show('task')}
	onleave={() => workspace.close()}
>
	{#snippet actions()}
		<button type="button" class="button primary" title={m.action_compile_title()} disabled={!workspace.ready || workspace.compiling} onclick={() => void workspace.compile()}>{m.action_compile()}</button>
		{#if workspace.hasMain}<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.run()}>{m.action_run()}</button>{/if}
		{#if workspace.sources.size}<button type="button" class={['button plain bug', { on: workspace.debugCalls }]} aria-label={m.debug_title()} title={workspace.debugCalls ? m.debug_calls_active() : m.debug_run_title()} aria-haspopup="menu" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={(e) => openDebugMenu(e.currentTarget)}><Bug /></button>{/if}
		{#if workspace.hasTests && mayRunTests}<button type="button" class="button plain" disabled={!workspace.ready || workspace.compiling || workspace.running} onclick={() => void workspace.test()}>{m.action_test()}</button>{/if}
		{#if stoppable}<button type="button" class="button plain stop" onclick={() => void workspace.stop()}>{m.action_stop()}</button>{/if}
	{/snippet}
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
				<DebugPanel debug={workspace.debug} outdated={workspace.debugOutdated} />
			{:else if task && hasTask && left === 'task'}
				<TaskPanel {task} />
			{:else if teaches && left === 'task'}
				<TeachPanel draft={opened.draft!} before={opened.flushed} doc={project.doc} />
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
					{#each workspace.tabs as path (path)}
						<!-- With the middle button as well, as in browsers. -->
						<div class={['tab', { chosen: workspace.active === path }]} role="presentation" onmousedown={(e) => e.button === 1 && e.preventDefault()} onauxclick={(e) => e.button === 1 && workspace.closeTab(path)}>
							<button type="button" aria-current={workspace.active === path ? 'true' : undefined} onclick={() => (workspace.active = path)} {@attach !path.endsWith('.java') && mayChange && contextMenu((anchor) => openFileMenu(path, anchor))}>{titleOf(path)}</button>
							<button type="button" class="close" aria-label={m.tab_close({ name: titleOf(path) })} title={m.tab_close({ name: titleOf(path) })} onclick={() => workspace.closeTab(path)}><CloseIcon /></button>
						</div>
					{/each}
					</nav>
					{#if mayChange}<button type="button" class="button plain small" title={m.editor_format_title()} disabled={!workspace.active?.endsWith('.java')} onclick={() => editor.format()}>{m.editor_format()}</button>{/if}
				</div>
				<Editor {workspace} language={javaCode(workspace)} compile={() => void workspace.compile()} fixed={!mayChange} awareness={connection?.awareness} empty={part === 'diagram' ? undefined : m.editor_empty_diagram()} bind:this={editor} />
			</div>
			<Splitter name="code" label={m.split_code()} bind:share={codeShare} min={[130, 150]} />
			<Output {workspace} hiddenTests={task?.info.hidden} />
		</div>
	</main>
</ProjectFrame>

<div class="inspectors">
	{#each inspectors as { object, anchor, level } (object)}
		<Inspector {workspace} {object} {anchor} {level} onfront={() => toFront(object)} onclose={() => (inspected = inspected.filter((i) => i.object !== object))} />
	{/each}
</div>
{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new-class'}
	{const { near } = $derived(dialog)}
	<ClassDialog tests={workspace.options.mayTest} problemWith={(name) => workspace.nameProblem(name)} ondone={(name, kind) => createClass(name, kind, near)} onclose={close} />
{:else if dialog?.kind === 'rename-class'}
	{const path = $derived(dialog.path)}
	<ClassDialog current={className(path)} problemWith={(name) => workspace.nameProblem(name, path)} ondone={(name) => workspace.renameClass(path, name)} onclose={close} />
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
{/if}

<style>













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
		gap: var(--gap);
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

	.title nav {
		margin-left: -18px;
		padding: 0;
	}
	.title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: var(--bar);
		padding: 0 6px 0 24px;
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
		min-height: var(--bar);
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
	.tab {
		display: flex;
		border-bottom: 3px solid transparent;
	}
	.tab.chosen {
		border-bottom-color: var(--accent);
	}
	.tab:hover {
		background: var(--hover);
	}
	.tab button {
		min-height: calc(var(--bar) - 3px);
		padding-right: 4px;
		border-bottom: 0;
	}
	.tab .close {
		display: inline-flex;
		width: 30px;
		align-items: center;
		justify-content: center;
		padding: 0;
		color: var(--muted);
	}
	.tab .close:hover {
		color: var(--ink);
	}
	.tab .close :global(svg) {
		width: 11px;
		height: 11px;
	}
	/* Also without tabs, the button next to them stays where it is. */
	.files {
		min-height: calc(var(--bar) + 1px);
	}
	@media (max-width: 900px) {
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
