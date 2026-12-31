<script lang="ts">
	import { tick } from 'svelte';
	import { SvelteFlow, SvelteFlowProvider, type Edge } from '@xyflow/svelte';
	import '@xyflow/svelte/dist/base.css';
	import { inherit, type InheritProblem } from '../java/inherit';
	import { className } from '../java/source';
	import { shortType } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { Position } from '../project/bluej';
	import { touch } from '../touch';
	import { placeWithin } from '../project/place';
	import { isMain, type Call, type Workspace } from '../workspace.svelte';
	import ArrowEdge from './ArrowEdge.svelte';
	import ClassNodeView, { type ClassNode } from './ClassNode.svelte';
	import { onContextMenu } from './contextMenu';
	import LinkArrow from './LinkArrow.svelte';
	import DiagramTools, { VIEW } from './DiagramTools.svelte';
	import type { MenuContent } from './Menu.svelte';
	import { signature } from './signature';

	interface Props {
		workspace: Workspace;
		/** Whether it can only be looked at. */
		fixed?: boolean;
		openMenu: (menu: MenuContent) => void;
		call: (call: Call) => void;
		rename: (path: string) => void;
		remove: (path: string) => void;
		/** near: on the screen. */
		create: (near: Position) => void;
		/** While an arrow for inheritance is drawn: from which class, once that is chosen. */
		linking: { from: string | null; problem?: InheritProblem; mouse?: Position } | null;
	}
	let { workspace, fixed = false, openMenu, call, rename, remove, create, linking = $bindable() }: Props = $props();
	let area = $state<HTMLElement>()!;
	let tools = $state<DiagramTools>();

	/** A free place on the screen for a new class, if there is one. */
	export function freePlace(name: string, near?: Position): Position | undefined {
		if (!tools) return undefined;
		const size = { width: Math.max(104, name.length * 9.5 + 32), height: 72 };
		const point = near && tools.toDiagram(near);
		return placeWithin(tools.visible(area), tools.boxes(), size, point) ?? undefined;
	}
	/** Shows all classes, also those just added. */
	export async function showAll() {
		await tick();
		// Svelte Flow measures new ones first.
		requestAnimationFrame(() => requestAnimationFrame(() => tools?.fit()));
	}

	function pick(path: string) {
		if (!linking) {
			told = workspace.stale.has(path) ? path : null;
			return void (workspace.active = path);
		}
		const { from } = linking;
		if (from === null) return void (linking = { ...linking, from: path });
		const result = inherit(workspace.project.sources(), from, path);
		if ('problem' in result) return void (linking = { ...linking, problem: result.problem });
		workspace.project.setText(from, result.text);
		workspace.active = from;
		linking = null;
	}
	/** The note goes where the mouse is; a finger is only there when it touches. */
	function onpointermove(e: PointerEvent) {
		if (linking && e.pointerType !== 'touch') linking = { ...linking, mouse: { x: e.clientX, y: e.clientY } };
	}
	const problems = { same: m.inherit_same, 'not-possible': m.inherit_not_possible, cycle: m.inherit_cycle, unfinished: m.inherit_unfinished, package: m.inherit_package };
	const step = $derived(!linking ? '' : linking.problem ? problems[linking.problem]() : linking.from === null ? m.inherit_first() : m.inherit_second());

	function oncontextmenu(e: MouseEvent & { currentTarget: HTMLElement }) {
		if (fixed || (e.target as Element).closest('button')) return;
		const at = { x: e.clientX, y: e.clientY };
		onContextMenu(e, (anchor) => openMenu({ label: m.diagram_title(), anchor, at, main: [{ text: m.class_new(), run: () => create(at) }] }));
	}

	const nodeTypes = { class: ClassNodeView };
	const edgeTypes = { arrow: ArrowEdge };
	const failed = $derived(new Set(workspace.diagnostics.filter((d) => d.kind === 'error').map((d) => d.file)));
	/** A class that had stripes when it was chosen: it says what they mean, until they are gone. */
	let told = $state<string | null>(null);
	$effect(() => {
		if (told !== null && !workspace.stale.has(told)) told = null;
	});
	const uncompiled = $derived(told !== null && !linking && workspace.ready && !workspace.running && !workspace.compiling && workspace.stale.has(told) && !failed.has(told) ? className(told) : null);

	// Svelte Flow changes the nodes while one is dragged; the project gets
	// the place at the end.
	let nodes = $state.raw<ClassNode[]>([]);
	// By itself, or each move of the mouse would make all nodes anew.
	const chosen = $derived(linking?.from);
	$effect.pre(() => {
		nodes = [...workspace.sources].map(([path, info]) => ({
			id: path,
			type: 'class' as const,
			position: workspace.positions.get(path) ?? { x: 0, y: 0 },
			data: {
				name: className(path),
				kind: info.kind,
				state: failed.has(path) ? ('error' as const) : workspace.stale.has(path) ? ('stale' as const) : ('compiled' as const),
				active: workspace.active === path,
				chosen: chosen === path,
				test: info.isTest,
				select: () => pick(path),
				open: (anchor: HTMLElement) => void open(path, anchor)
			}
		}));
	});
	const edges = $derived<Edge[]>(workspace.arrows.map(({ from, to, type }) => ({ id: `${from}→${to}`, source: from, target: to, type: 'arrow', data: { type } })));

	async function open(path: string, anchor: HTMLElement) {
		workspace.active = path;
		const name = className(path);
		await workspace.settle();
		const info = workspace.running ? null : await workspace.describeSource(path);
		const abstract = info?.modifiers.includes('abstract');
		const constructors = !info || abstract ? [] : info.constructors.filter((c) => !c.modifiers.includes('private'));
		const statics = info?.methods.filter((method) => method.modifiers.includes('static') && !method.modifiers.includes('private')) ?? [];
		openMenu({
			label: m.class_menu({ name }),
			anchor,
			main: [
				...constructors.map((member) => ({ text: `new ${signature(member, name)}`, code: true, run: () => call({ kind: 'new', className: info!.name, member }) })),
				...statics.map((member) => ({
					text: `${shortType(member.returnType)} ${signature(member)}`,
					code: true,
					run: () => (isMain(member) ? void workspace.run(path) : call({ kind: 'method', target: info!.name, member }))
				})),
				...(info?.methods.some((method) => isMain(method) && !method.modifiers.includes('static')) ? [{ text: m.class_run_main(), run: () => void workspace.run(path) }] : []),
				...(!info && workspace.ready && !workspace.running ? [{ text: m.action_compile(), run: () => void workspace.compile() }] : [])
			],
			empty: workspace.running ? m.runtime_running() : info ? m.class_no_constructors() : undefined,
			more: fixed
				? undefined
				: [
						{ text: m.action_rename(), run: () => rename(path) },
						{ text: m.action_delete(), danger: true, run: () => remove(path) }
					]
		});
	}
</script>

<svelte:window {onpointermove} />

<!-- svelte-ignore a11y_no_static_element_interactions (what the menu offers is also a button above) -->
<div class={['diagram', { linking }]} bind:this={area} {oncontextmenu}>
	{#if workspace.sources.size === 0}
		<p class="empty">{m.diagram_empty()}</p>
	{:else}
		<SvelteFlowProvider>
			<SvelteFlow
				bind:nodes
				{edges}
				{nodeTypes}
				{edgeTypes}
				fitView
				fitViewOptions={VIEW}
				minZoom={0.3}
				maxZoom={2}
				nodesConnectable={false}
				nodesDraggable={!linking && !fixed}
				onpaneclick={() => (linking = null)}
				nodesFocusable={false}
				edgesFocusable={false}
				elementsSelectable={false}
				nodeDragThreshold={5}
				autoPanOnNodeDrag={false}
				zoomOnDoubleClick={false}
				proOptions={{ hideAttribution: true }}
				onnodedragstop={({ targetNode }) => targetNode && workspace.project.move(targetNode.id, targetNode.position)}
			/>
			<DiagramTools bind:this={tools} />
		</SvelteFlowProvider>
		{#if uncompiled}
			<div class="uncompiled" role="status">
				<span>{m.class_stale_hint({ name: uncompiled })}</span>
				<button type="button" class="button small primary" onclick={() => void workspace.compile()}>{m.action_compile()}</button>
			</div>
		{/if}
		<p class={['hint', { step: linking, problem: linking?.problem }]} aria-live="polite">
			{linking ? `${step} ${m.inherit_cancel()}` : fixed ? (touch ? m.diagram_hint_fixed_touch() : m.diagram_hint_fixed()) : touch ? m.diagram_hint_touch() : m.diagram_hint()}
		</p>
		{#if linking?.mouse}<LinkArrow {area} from={linking.from} mouse={linking.mouse} text={step} problem={!!linking.problem} />{/if}
	{/if}
</div>

<style>
	.diagram {
		position: relative;
		flex: 1;
		min-height: 300px;
	}
	.diagram :global(.svelte-flow) {
		position: absolute;
		inset: 0;
		background: transparent;
	}
	.hint,
	.empty {
		position: absolute;
		right: 150px;
		bottom: 8px;
		left: 14px;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.4;
		pointer-events: none;
	}
	.uncompiled {
		position: absolute;
		z-index: 5;
		top: 10px;
		left: 14px;
		display: flex;
		max-width: calc(100% - 28px);
		align-items: center;
		gap: 12px;
		padding: 8px 8px 8px 14px;
		border-radius: 12px;
		background: var(--surface);
		box-shadow: var(--shadow);
		font-size: 15px;
		line-height: 1.35;
	}
	.uncompiled .button {
		flex: none;
	}
	.step {
		color: var(--accent);
		font-size: 16px;
		font-weight: 600;
	}
	.problem {
		color: var(--error);
	}
	.linking :global(.class) {
		cursor: pointer;
	}
	.hint {
		background: var(--bg);
	}
	.empty {
		inset: 40px 24px auto;
		font-size: 16px;
	}
</style>
