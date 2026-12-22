<script lang="ts">
	import { useSvelteFlow } from '@xyflow/svelte';
	import { m } from '../paraglide/messages';

	const flow = useSvelteFlow();
	const tools = [
		{ label: m.diagram_zoom_out(), path: 'M4 10H16', run: () => flow.zoomOut() },
		{ label: m.diagram_zoom_in(), path: 'M4 10H16M10 4V16', run: () => flow.zoomIn() },
		{ label: m.diagram_fit(), path: 'M4 8V4H8M12 4H16V8M16 12V16H12M8 16H4V12', run: () => flow.fitView({ maxZoom: 1, padding: '24px' }) }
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
		border-radius: 14px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}
	button {
		display: inline-flex;
		width: 44px;
		height: 44px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 14px;
		background: transparent;
		cursor: pointer;
	}
	button:hover {
		background: var(--hover);
	}
</style>
