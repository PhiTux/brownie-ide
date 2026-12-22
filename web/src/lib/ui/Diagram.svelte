<script lang="ts">
	import { SvelteFlow, SvelteFlowProvider, type Edge } from '@xyflow/svelte';
	import '@xyflow/svelte/dist/base.css';
	import { className } from '../java/source';
	import { shortType } from '../java/values';
	import { m } from '../paraglide/messages';
	import { isMain, type Call, type Workspace } from '../workspace.svelte';
	import ArrowEdge from './ArrowEdge.svelte';
	import ClassNodeView, { type ClassNode } from './ClassNode.svelte';
	import DiagramTools from './DiagramTools.svelte';
	import type { MenuContent } from './Menu.svelte';
	import { signature } from './signature';

	interface Props {
		workspace: Workspace;
		openMenu: (menu: MenuContent) => void;
		call: (call: Call) => void;
		rename: (path: string) => void;
		remove: (path: string) => void;
	}
	let { workspace, openMenu, call, rename, remove }: Props = $props();

	const nodeTypes = { class: ClassNodeView };
	const edgeTypes = { arrow: ArrowEdge };
	const failed = $derived(new Set(workspace.diagnostics.filter((d) => d.kind === 'error').map((d) => d.file)));

	// Svelte Flow changes the nodes while one is dragged; the project gets
	// the place at the end.
	let nodes = $state.raw<ClassNode[]>([]);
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
				test: info.isTest,
				select: () => (workspace.active = path),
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
			more: [
				{ text: m.action_rename(), run: () => rename(path) },
				{ text: m.action_delete(), danger: true, run: () => remove(path) }
			]
		});
	}
</script>

<div class="diagram">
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
				fitViewOptions={{ maxZoom: 1, padding: '24px' }}
				minZoom={0.3}
				maxZoom={2}
				nodesConnectable={false}
				nodesFocusable={false}
				edgesFocusable={false}
				elementsSelectable={false}
				nodeDragThreshold={5}
				zoomOnDoubleClick={false}
				proOptions={{ hideAttribution: true }}
				onnodedragstop={({ targetNode }) => targetNode && workspace.project.move(targetNode.id, targetNode.position)}
			/>
			<DiagramTools />
		</SvelteFlowProvider>
		<p class="hint">{m.diagram_hint()}</p>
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
	.hint {
		background: var(--bg);
	}
	.empty {
		inset: 40px 24px auto;
		font-size: 16px;
	}
</style>
