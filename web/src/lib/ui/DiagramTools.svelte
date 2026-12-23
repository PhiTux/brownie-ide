<script lang="ts" module>
	/** Leaves room for the hint and the buttons at the bottom. */
	export const VIEW = { maxZoom: 1, padding: { x: '24px', top: '24px', bottom: '64px' } } as const;
</script>

<script lang="ts">
	import { useSvelteFlow } from '@xyflow/svelte';
	import { m } from '../paraglide/messages';
	import type { Box } from '../project/place';

	const flow = useSvelteFlow();

	/** The part of the diagram on the screen, without the strip at the bottom with the hint and the buttons. */
	export function visible(area: HTMLElement): Box {
		const { left, top, right, bottom } = area.getBoundingClientRect();
		const [from, to] = [flow.screenToFlowPosition({ x: left, y: top }), flow.screenToFlowPosition({ x: right, y: bottom - 50 })];
		return { ...from, width: to.x - from.x, height: to.y - from.y };
	}
	export const toDiagram = (place: { x: number; y: number }) => flow.screenToFlowPosition(place);
	export const boxes = (): Box[] => flow.getNodes().map((node) => ({ ...node.position, width: node.measured?.width ?? 130, height: node.measured?.height ?? 54 }));
	export function fit() {
		void flow.fitView({ ...VIEW, duration: 250 });
	}
	const tools = [
		{ label: m.diagram_zoom_out(), path: 'M4 10H16', run: () => flow.zoomOut() },
		{ label: m.diagram_zoom_in(), path: 'M4 10H16M10 4V16', run: () => flow.zoomIn() },
		{ label: m.diagram_fit(), path: 'M4 8V4H8M12 4H16V8M16 12V16H12M8 16H4V12', run: fit }
	];
</script>

<div class="tools">
	{#each tools as tool (tool.path)}
		<button type="button" aria-label={tool.label} title={tool.label} onclick={tool.run}>
			<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d={tool.path} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
		</button>
	{/each}
</div>

<style>
	.tools {
		position: absolute;
		right: 0;
		bottom: 0;
		display: flex;
		overflow: hidden;
		border: 1px solid var(--button-line);
		border-radius: 12px;
		background: var(--button);
		box-shadow: var(--shadow);
	}
	button {
		display: inline-flex;
		width: 44px;
		height: 44px;
		align-items: center;
		justify-content: center;
		border: 0;
		background: transparent;
		cursor: pointer;
	}
	button + button {
		border-left: 1px solid var(--button-line);
	}
	button:focus-visible {
		outline-offset: -3px;
	}
	button:hover {
		background: var(--button-hover);
	}
</style>
