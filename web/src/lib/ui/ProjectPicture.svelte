<script lang="ts">
	import type { Position } from '../project/bluej';

	let { places, lines }: { places: Position[]; lines: [number, number][] } = $props();
	const [width, height, w, h, edge] = [240, 104, 46, 24, 14];
	const boxes = $derived.by(() => {
		const xs = places.map((p) => p.x);
		const ys = places.map((p) => p.y);
		const [left, top] = [Math.min(...xs), Math.min(...ys)];
		const [spanX, spanY] = [Math.max(...xs) - left, Math.max(...ys) - top];
		const scale = Math.min((width - w - 2 * edge) / (spanX || 1), (height - h - 2 * edge) / (spanY || 1), 0.55);
		return places.map((p) => ({ x: width / 2 + (p.x - left - spanX / 2) * scale, y: height / 2 + (p.y - top - spanY / 2) * scale }));
	});
</script>

<svg viewBox="0 0 {width} {height}" aria-hidden="true">
	{#each lines as [a, b] (`${a}-${b}`)}
		{#if boxes[a] && boxes[b]}<path d="M{boxes[a].x} {boxes[a].y}L{boxes[b].x} {boxes[b].y}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3" />{/if}
	{/each}
	{#each boxes as box, i (i)}
		<rect x={box.x - w / 2} y={box.y - h / 2} width={w} height={h} rx="7" fill="var(--class)" />
		<path d="M{box.x - 13} {box.y - 3}h26" stroke="#9a7200" stroke-width="2.500" />
	{/each}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 104px;
		background: var(--picture);
	}
</style>
