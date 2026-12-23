<script lang="ts">
	import { useInternalNode, type EdgeProps, type InternalNode } from '@xyflow/svelte';
	import { arrowPaths } from './arrow';

	let { source, target, data }: EdgeProps = $props();
	const from = useInternalNode(() => ({ id: source }));
	const to = useInternalNode(() => ({ id: target }));
	const inherits = $derived(data?.type !== 'uses');

	function box(node: InternalNode) {
		const width = (node.measured.width ?? 0) / 2;
		const height = (node.measured.height ?? 0) / 2;
		return { x: node.internals.positionAbsolute.x + width, y: node.internals.positionAbsolute.y + height, width, height };
	}

	/** From the middle of one box to the border of the other. */
	const path = $derived.by(() => {
		if (!from.current || !to.current) return null;
		const a = box(from.current);
		const b = box(to.current);
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const length = Math.hypot(dx, dy);
		// Boxes on top of each other leave no room for an arrow.
		if (Math.abs(dx) < b.width && Math.abs(dy) < b.height) return null;
		const share = Math.min(b.width / Math.abs(dx || 0.01), b.height / Math.abs(dy || 0.01));
		const [ux, uy] = [dx / length, dy / length];
		return arrowPaths(a, { x: b.x - dx * share - ux * 2, y: b.y - dy * share - uy * 2 }, inherits);
	});
</script>

{#if path}
	<g fill="none" stroke="var(--muted)" stroke-width="1.7">
		<path d={path.line} stroke-dasharray={data?.type === 'extends' ? undefined : '6 4'} />
		<path d={path.head} stroke-linejoin="round" fill={inherits ? 'var(--bg)' : 'none'} />
	</g>
{/if}
