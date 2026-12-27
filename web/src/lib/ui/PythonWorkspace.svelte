<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { Opened } from '../opened.svelte';
	import { m } from '../paraglide/messages';
	import { isPython, PythonWorkspace } from '../python/workspace.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DebugPanel from './DebugPanel.svelte';
	import Editor from './Editor.svelte';
	import FileTree from './FileTree.svelte';
	import Graphics from './Graphics.svelte';
	import Bug from './icons/Bug.svelte';
	import CloseIcon from './icons/Close.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import NameDialog from './NameDialog.svelte';
	import ProjectFrame from './ProjectFrame.svelte';
	import { pythonCode } from './python';
	import PythonConsole from './PythonConsole.svelte';
	import QuestionDialog from './QuestionDialog.svelte';
	import Splitter, { storedShare } from './Splitter.svelte';
	import TaskPanel from './TaskPanel.svelte';
	import TeachPanel from './TeachPanel.svelte';

	/** A project in Python: its files, the code, and a console below it. */
	let { opened }: { opened: Opened } = $props();
	const { project, connection, task, mayChange, teaches, hasTask } = $derived(opened);
	// svelte-ignore state_referenced_locally
	const workspace = new PythonWorkspace(project, { mayChange: () => opened.mayChange });
	onMount(() => void workspace.start());
	onDestroy(() => workspace.close());

	// svelte-ignore state_referenced_locally
	let left = $state<'task' | 'files'>(hasTask ? 'task' : 'files');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new' } | { kind: 'rename' | 'delete'; path: string } | null>(null);
	const close = () => (dialog = null);
	let frame: ProjectFrame;
	let editor = $state<Editor>();

	let filesShare = $state(storedShare('files'));
	let codeShare = $state(storedShare('python-code'));
	let middleShare = $state(storedShare('middle'));
	let graphicsShare = $state(storedShare('graphics'));

	const hasGraphics = $derived(!!workspace.picture || workspace.plots.length > 0 || !!workspace.still);
	/** A picture of the project, which is shown in place of the code. */
	const picture = $derived.by(() => {
		const { active } = workspace;
		const data = active && project.files.get(active);
		const type = active && /\.(png|jpe?g|gif|bmp|webp|ico)$/i.exec(active)?.[1].toLowerCase();
		if (!(data instanceof Uint8Array) || !type) return null;
		return URL.createObjectURL(new Blob([data as BlobPart], { type: `image/${type === 'jpg' ? 'jpeg' : type}` }));
	});
	$effect(() => {
		const url = picture;
		return () => {
			if (url) URL.revokeObjectURL(url);
		};
	});

	/** Not for what is over at once, or the button would flicker. */
	let stoppable = $state(false);
	$effect(() => {
		if (!workspace.running) return void (stoppable = false);
		const timer = setTimeout(() => (stoppable = true), 200);
		return () => clearTimeout(timer);
	});

	const run = () => void workspace.run();
	function onkeydown(e: KeyboardEvent) {
		if (frame.blocked()) return;
		const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
		// In other editors for Python, F5 runs the program. Loading the page again is still possible with Ctrl+R.
		if ((e.key === 'F5' && !ctrl && !e.shiftKey) || (ctrl && e.key === 'Enter')) {
			if (!e.repeat && !e.defaultPrevented) run();
		} else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'i' && mayChange) editor?.format();
		else return;
		e.preventDefault();
	}

	function openDebugMenu(anchor: HTMLElement) {
		const { program, debugConsole, debugEverywhere, paths } = workspace;
		menu = {
			label: m.debug_title(),
			anchor,
			main: [
				...(program ? [{ text: m.python_debug_run({ name: program }), run: () => void workspace.run(program, { debug: true }) }] : []),
				{
					text: debugConsole ? m.python_debug_console_off() : m.python_debug_console_on(),
					run: () => {
						workspace.debugConsole = !debugConsole;
						if (!debugConsole) workspace.note('info', m.python_debug_console_hint());
					}
				},
				...(paths.some((path) => isPython(path) && path.includes('/')) ? [{ text: debugEverywhere ? m.python_debug_here() : m.python_debug_everywhere(), run: () => (workspace.debugEverywhere = !debugEverywhere) }] : [])
			]
		};
	}
	function openFileMenu(path: string, anchor: HTMLElement) {
		const main = [
			...(isPython(path)
				? [
						{ text: m.action_run(), run: () => void workspace.run(path) },
						{ text: m.python_debug(), run: () => void workspace.run(path, { debug: true }) }
					]
				: []),
			...(mayChange
				? [
						{ text: m.action_rename(), run: () => (dialog = { kind: 'rename', path }) },
						{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete', path }) }
					]
				: [])
		];
		if (main.length) menu = { label: m.file_menu({ name: path }), anchor, main };
	}
	/** Without an ending, it is meant to be a program. */
	const withEnding = (path: string) => (/\.[^/.]+$/.test(path) ? path : `${path}.py`);
	const problems = { invalid: m.python_path_invalid, taken: m.file_name_taken, sort: m.file_name_sort };
	function problemWith(path: string, except?: string): string {
		const problem = workspace.pathProblem(except && !/\.[^/.]+$/.test(except) ? path : withEnding(path), except);
		return problem ? problems[problem]() : '';
	}
	/** Next to the file that is open. */
	const directory = $derived(workspace.active?.slice(0, workspace.active.lastIndexOf('/') + 1) ?? '');

	const doing = $derived.by(() => {
		const { runtime, packages } = workspace;
		if (runtime.state === 'loading') return m.python_loading({ percent: Math.round(runtime.share * 100) });
		if (runtime.state === 'starting') return m.python_starting();
		if (runtime.state === 'failed') return crossOriginIsolated ? m.python_failed() : m.runtime_unsupported();
		if (packages.length) return m.python_packages_loading({ names: packages.join(', ') });
		if (workspace.waiting) return m.python_waiting();
		if (workspace.recording) return m.python_recording();
		return workspace.running === 'program' ? m.runtime_running() : null;
	});
</script>

<svelte:window {onkeydown} />

{#if workspace.question}{#key workspace.question}<QuestionDialog question={workspace.question} answer={(text) => workspace.answer(text)} />{/key}{/if}

<ProjectFrame
	bind:this={frame}
	{opened}
	name={workspace.name}
	{doing}
	loading={workspace.runtime.state === 'loading' ? workspace.runtime.share : null}
	failed={workspace.runtime.state === 'failed'}
	busy={!!dialog || !!workspace.question}
	note={(kind, text) => workspace.note(kind, text)}
	add={(imported, replace) => workspace.add(imported, replace)}
	onleave={() => workspace.close()}
>
	{#snippet actions()}
		<button type="button" class="button primary" title={workspace.program ? m.python_run_title({ name: workspace.program }) : undefined} disabled={!workspace.ready || !workspace.program} onclick={run}
			><svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M2 1.500v13L12.500 8z" fill="currentColor" stroke="currentColor" stroke-width="1.500" stroke-linejoin="round" /></svg>{m.action_run()}</button
		>
		<button type="button" class={['button plain bug', { on: workspace.debugConsole }]} aria-label={m.debug_title()} title={workspace.debugConsole ? m.python_debug_console_active() : m.debug_run_title()} aria-haspopup="menu" disabled={!workspace.ready || !!workspace.running} onclick={(e) => openDebugMenu(e.currentTarget)}><Bug /></button>
		{#if stoppable}<button type="button" class="button plain stop" onclick={() => void workspace.stop()}>{m.action_stop()}</button>{/if}
	{/snippet}
	<main>
		<div class={['left', { sized: filesShare !== null, wide: left === 'task' }]} style:--share={filesShare}>
			<div class="card title">
				{#if hasTask || teaches}
					<nav aria-label={m.task_title()}>
						<button type="button" aria-current={left === 'task' ? 'true' : undefined} onclick={() => (left = 'task')}>{m.task_title()}</button>
						<button type="button" aria-current={left === 'files' ? 'true' : undefined} onclick={() => (left = 'files')}>{m.editor_files()}</button>
					</nav>
				{:else}<h2>{m.editor_files()}</h2>{/if}
				{#if mayChange && left === 'files'}<button type="button" class="button plain small new" aria-label={m.python_new_file()} title={m.python_new_file()} onclick={() => (dialog = { kind: 'new' })}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1v12M1 7h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg></button>{/if}
			</div>
			{#if left === 'task' && task && hasTask}<TaskPanel {task} />
			{:else if left === 'task' && teaches}<TeachPanel task={teaches} before={opened.flushed} doc={project.doc} />
			{:else}<FileTree paths={workspace.paths} active={workspace.active} running={workspace.running === 'program' ? workspace.program : null} choose={(path) => (workspace.active = path)} openMenu={openFileMenu} />{/if}
		</div>
		<Splitter name="files" label={m.python_split_files()} upright bind:share={filesShare} min={[170, 500]} />
		<div class={['middle', { sized: middleShare !== null && (hasGraphics || workspace.debug) }]} style:--share={middleShare}>
			<div class={['card code', { sized: codeShare !== null }]} style:--share={codeShare}>
				<div class="file">
					<h2>{workspace.active ?? ''}</h2>
					{#if mayChange}<button type="button" class="button plain small" title={m.editor_format_title()} disabled={!workspace.active || !isPython(workspace.active)} onclick={() => editor?.format()}>{m.editor_format()}</button>{/if}
				</div>
				{#if picture}<div class="picture"><img src={picture} alt={workspace.active} /></div>
				{:else if workspace.active && !project.text(workspace.active)}<p class="muted">{m.python_no_text()}</p>{/if}
				<div class={['editor', { hidden: !!workspace.active && !project.text(workspace.active) }]}><Editor {workspace} language={pythonCode(workspace)} fixed={!mayChange} awareness={connection?.awareness} bind:this={editor} /></div>
			</div>
			<Splitter name="python-code" label={m.python_split_console()} bind:share={codeShare} min={[130, 130]} />
			<PythonConsole {workspace} />
		</div>
		{#if hasGraphics || workspace.debug}
			<Splitter name="middle" label={m.python_split_right()} upright bind:share={middleShare} min={[320, 280]} />
			<div class="right">
				{#if hasGraphics}<div class={['graphics', { sized: graphicsShare !== null && workspace.debug }]} style:--share={graphicsShare}><Graphics {workspace} /></div>{/if}
				{#if hasGraphics && workspace.debug}<Splitter name="graphics" label={m.python_split_graphics()} bind:share={graphicsShare} min={[140, 200]} />{/if}
				{#if workspace.debug}
					<div class="debugger">
						<div class="card title">
							<h2>{m.debug_title()}</h2>
							<button type="button" class="button plain small" aria-label={m.debug_close()} title={m.debug_close()} onclick={() => workspace.closeDebugger()}><CloseIcon /></button>
						</div>
						<DebugPanel debug={workspace.debug} outdated={workspace.debugOutdated} />
					</div>
				{/if}
			</div>
		{/if}
	</main>
</ProjectFrame>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NameDialog title={m.python_new_file()} label={m.file_name()} current={directory} action={m.project_create()} problemWith={(path) => problemWith(path)} ondone={(path) => workspace.create(withEnding(path))} onclose={close} />
{:else if dialog?.kind === 'rename'}
	{const path = $derived(dialog.path)}
	<NameDialog title={m.file_rename()} label={m.python_path()} current={path} action={m.action_rename()} problemWith={(name) => problemWith(name, path)} ondone={(name) => workspace.rename(path, /\.[^/.]+$/.test(path) ? withEnding(name) : name)} onclose={close} />
{:else if dialog?.kind === 'delete'}
	{const path = $derived(dialog.path)}
	<ConfirmDialog title={m.file_delete()} text={m.file_delete_text({ name: path })} onconfirm={() => workspace.remove(path)} onclose={close} />
{/if}

<style>
	main {
		display: flex;
		min-height: 0;
		flex: 1;
	}
	.left,
	.middle,
	.right,
	.debugger {
		display: flex;
		min-width: 0;
		min-height: 0;
		flex-direction: column;
	}
	.left {
		width: 230px;
		flex: none;
		gap: 14px;
	}
	.left.wide {
		width: 380px;
	}
	.left.sized {
		width: auto;
		min-width: 170px;
		flex: 0 1 calc(var(--share) * 100%);
	}
	.middle,
	.right {
		flex: 1 1 0;
	}
	.middle {
		min-width: 320px;
	}
	.middle.sized {
		flex: 0 1 calc(var(--share) * 100%);
	}
	.right {
		min-width: 280px;
	}
	.graphics,
	.debugger {
		min-height: 0;
		flex: 1 1 0;
	}
	.graphics {
		display: flex;
		flex-direction: column;
	}
	.graphics.sized {
		min-height: 140px;
		flex: 0 1 calc(var(--share) * 100%);
	}
	.debugger {
		gap: 14px;
	}
	.title {
		display: flex;
		min-height: 46px;
		flex: none;
		align-items: center;
		justify-content: space-between;
		padding: 0 8px 0 20px;
	}
	h2 {
		min-width: 0;
		overflow: hidden;
		font-size: 16px;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	nav {
		display: flex;
		margin-left: -14px;
	}
	nav button {
		min-height: 46px;
		padding: 0 14px;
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
	.new {
		color: var(--accent);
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
		min-height: 130px;
		flex: 1 1 0;
	}
	.file {
		display: flex;
		min-height: 46px;
		flex: none;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 0 8px 0 20px;
		border-bottom: 1px solid var(--line);
	}
	.editor {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
	}
	.editor.hidden {
		display: none;
	}
	.picture {
		display: flex;
		min-height: 0;
		flex: 1;
		align-items: center;
		justify-content: center;
		padding: 20px;
		background: var(--picture);
	}
	.picture img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	.code p {
		padding: 24px;
	}
	@media (max-width: 900px) {
		main {
			flex-direction: column;
		}
		.left,
		.left.wide,
		.left.sized,
		.middle,
		.middle.sized,
		.right {
			width: auto;
			min-width: 0;
			flex: none;
		}
		.left > :global(nav.card) {
			max-height: 240px;
			flex: none;
		}
		.code,
		.code.sized {
			height: 45dvh;
			min-height: 300px;
			flex: none;
		}
		.code.sized ~ :global(section) {
			height: 250px;
			flex: none;
		}
		.graphics,
		.graphics.sized {
			height: 60dvh;
			flex: none;
		}
		.debugger {
			flex: none;
		}
	}
</style>
