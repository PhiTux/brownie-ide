<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { Awareness } from 'y-protocols/awareness';
	import * as Y from 'yjs';
	import { m } from '../paraglide/messages';
	import type { Debugger } from '../debugger.svelte';
	import type { Place } from '../output.svelte';
	import type { Breakpoints } from '../breakpoints.svelte';
	import type { Project } from '../project/project';
	import { createEditor, type CodeLanguage, type Editor, type Mark } from './codemirror';
	import { scopes } from './theme.svelte';
	import Zoom from './Zoom.svelte';
	import { zoom, zoomable } from './zoom.svelte';

	interface Host {
		readonly project: Project;
		readonly active: string | null;
		readonly jump: Place | null;
		readonly diagnostics: (Mark & { file: string | null })[];
		readonly debug: Debugger | null;
		readonly debugOutdated: boolean;
		readonly breakpoints: Breakpoints;
	}
	/** compile: what else is to happen when the user saves. */
	let { workspace, language, compile = () => {}, awareness, fixed, empty = m.editor_empty() }: { workspace: Host; language: CodeLanguage; compile?: () => void; awareness?: Awareness; fixed?: boolean; /** What to do while nothing is open. */ empty?: string } = $props();
	let host: HTMLElement;
	let editor: Editor | null = null;
	const undo = new Map<Y.Text, Y.UndoManager>();
	const text = $derived(workspace.active ? workspace.project.text(workspace.active) : null);

	$effect(() => {
		if (!text) {
			editor?.hide();
			return;
		}
		let manager = undo.get(text);
		if (!manager) undo.set(text, (manager = new Y.UndoManager(text)));
		editor ??= createEditor(host, { compile, language, awareness, fixed, toggleBreakpoint: (line) => workspace.active && workspace.breakpoints.toggle(workspace.active, line) });
		editor.show(text, manager, workspace.active!, m.editor_label({ name: workspace.active! }));
	});
	$effect(() => {
		const { percent } = zoom;
		void text;
		editor?.zoom(percent);
	});
	$effect(() => {
		const { shown } = scopes;
		void text;
		editor?.colorScopes(shown);
	});
	$effect(() => {
		void text;
		editor?.mark(workspace.diagnostics.filter((d) => d.file === workspace.active));
	});
	$effect(() => {
		void text;
		editor?.showBreakpoints(workspace.breakpoints.of(workspace.active));
	});
	$effect(() => {
		const { jump } = workspace;
		if (jump && jump.path === workspace.active) editor?.goTo(jump.line, jump.column);
	});
	$effect(() => {
		void text;
		const { debug, active, debugOutdated } = workspace;
		// In other code, it would be another line.
		if (!active || !debug?.state || debugOutdated) return void editor?.showStep(null);
		const lines = debug.state.frames.slice(0, 200).map((frame) => (debug.pathOf(frame.file) === active ? frame.line : 0));
		editor?.showStep({ path: active, now: lines[debug.frame] || null, waiting: lines.filter((line, i) => line && i !== debug.frame) });
	});
	onDestroy(() => editor?.destroy());

	export function format() {
		editor?.format();
	}
</script>

<div class="editor" bind:this={host} hidden={!text} {@attach zoomable}></div>
{#if text}<Zoom />{/if}
{#if !text}<p>{empty}</p>{/if}

<style>
	.editor {
		flex: 1;
		min-height: 0;
	}
	.editor :global(.cm-editor) {
		height: 100%;
	}
	/* The last line can be scrolled above the buttons. */
	.editor :global(.cm-content) {
		padding-bottom: 60px;
	}
	p {
		padding: 24px;
		color: var(--muted);
	}
</style>
