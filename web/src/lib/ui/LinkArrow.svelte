<script lang="ts">
	// What one sees while an arrow for inheritance is drawn: a note at the
	// mouse, and the arrow from the first class to the mouse.
	import type { Position } from '../project/bluej';
	import { arrowPaths } from './arrow';

	interface Props {
		/** The diagram. */
		area: HTMLElement;
		/** The class where the arrow starts, once that is chosen. */
		from: string | null;
		mouse: Position;
		text: string;
		problem: boolean;
	}
	let { area, from, mouse, text, problem }: Props = $props();
	let width = $state(0);
	let height = $state(0);

	const arrow = $derived.by(() => {
		const box = from !== null && area.querySelector(`.svelte-flow__node[data-id="${CSS.escape(from)}"]`)?.getBoundingClientRect();
		if (!box) return null;
		const { left, top } = area.getBoundingClientRect();
		const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const [dx, dy] = [mouse.x - middle.x, mouse.y - middle.y];
		// It begins at the border of the class.
		const share = Math.min(box.width / 2 / Math.abs(dx || 0.01), box.height / 2 / Math.abs(dy || 0.01));
		if (share >= 1) return null;
		return arrowPaths({ x: middle.x + dx * share - left, y: middle.y + dy * share - top }, { x: mouse.x - left, y: mouse.y - top }, true);
	});
</script>

{#if arrow}
	<svg aria-hidden="true" fill="none" stroke="var(--accent)" stroke-width="2.200">
		<path d={arrow.line} />
		<path d={arrow.head} stroke-linejoin="round" fill="var(--bg)" />
	</svg>
{/if}
<!-- The hint in the diagram says the same to those who don't see it. -->
<p
	class={{ problem }}
	bind:offsetWidth={width}
	bind:offsetHeight={height}
	style:left="{Math.max(8, Math.min(mouse.x + 16, innerWidth - width - 8))}px"
	style:top="{mouse.y + 22 + height > innerHeight ? mouse.y - height - 12 : mouse.y + 22}px"
>
	{text}
</p>

<style>
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: hidden;
		pointer-events: none;
	}
	p {
		position: fixed;
		z-index: 20;
		width: max-content;
		max-width: 300px;
		padding: 6px 12px;
		border-radius: 10px;
		background: var(--accent);
		color: var(--on-accent);
		box-shadow: var(--shadow-high);
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
		pointer-events: none;
	}
	.problem {
		background: var(--error);
		color: var(--surface);
	}
</style>
