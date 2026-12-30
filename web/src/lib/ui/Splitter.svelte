<script lang="ts" module>
	function stored(name: string): number | null {
		try {
			const share = Number(localStorage.getItem(`split-${name}`));
			return share > 0 && share < 1 ? share : null;
		} catch {
			return null;
		}
	}
	export { stored as storedShare };
</script>

<script lang="ts">
	interface Props {
		/** Under which the browser remembers the share. */
		name: string;
		label: string;
		/** upright: between left and right; otherwise between above and below. */
		upright?: boolean;
		/** What the part before the bar takes of both, or null for the usual. */
		share: number | null;
		/** The least each part keeps, in pixels. */
		min: [before: number, after: number];
	}
	let { name, label, upright = false, share = $bindable(), min }: Props = $props();
	let bar: HTMLElement;
	/** The share in per cent, also if it is the usual one. */
	let now = $state(50);

	const sizeOf = (element: Element) => element.getBoundingClientRect()[upright ? 'width' : 'height'];
	const before = () => sizeOf(bar.previousElementSibling!);

	function resize(pixels: number) {
		const all = sizeOf(bar.parentElement!);
		share = Math.max(min[0], Math.min(pixels, all - min[1] - sizeOf(bar))) / all;
	}
	function remember() {
		try {
			if (share === null) localStorage.removeItem(`split-${name}`);
			else localStorage.setItem(`split-${name}`, String(share));
		} catch {
			// Then it holds until the page is left.
		}
	}

	function onpointerdown(e: PointerEvent) {
		if (e.button !== 0) return;
		const at = (e: PointerEvent) => (upright ? e.clientX : e.clientY);
		const start = before() - at(e);
		bar.setPointerCapture(e.pointerId);
		const move = (e: PointerEvent) => resize(start + at(e));
		const end = () => {
			bar.removeEventListener('pointermove', move);
			remember();
		};
		bar.addEventListener('pointermove', move);
		bar.addEventListener('lostpointercapture', end, { once: true });
	}
	function onkeydown(e: KeyboardEvent) {
		const step = { [upright ? 'ArrowLeft' : 'ArrowUp']: -24, [upright ? 'ArrowRight' : 'ArrowDown']: 24 }[e.key];
		if (!step) return;
		e.preventDefault();
		resize(before() + step);
		remember();
	}
	function measure(bar: HTMLElement) {
		const observer = new ResizeObserver(() => (now = Math.round((100 * before()) / sizeOf(bar.parentElement!))));
		observer.observe(bar.previousElementSibling!);
		return () => observer.disconnect();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a separator that can be moved is a control) -->
<div
	class={['splitter', { upright }]}
	role="separator"
	tabindex="0"
	aria-label={label}
	title={label}
	aria-orientation={upright ? 'vertical' : 'horizontal'}
	aria-valuenow={now}
	bind:this={bar}
	{@attach measure}
	{onpointerdown}
	{onkeydown}
	ondblclick={() => {
		share = null;
		remember();
	}}
></div>

<style>
	.splitter {
		position: relative;
		display: flex;
		height: var(--gap);
		flex: none;
		align-items: center;
		justify-content: center;
		cursor: row-resize;
		touch-action: none;
		user-select: none;
	}
	.upright {
		width: var(--gap);
		height: auto;
		cursor: col-resize;
	}
	/* Easier to catch than it is wide. */
	.splitter::before {
		position: absolute;
		inset: -3px 0;
		content: '';
	}
	.upright::before {
		inset: 0 -3px;
	}
	@media (pointer: coarse) {
		.splitter::before {
			inset: -8px 0;
		}
		.upright::before {
			inset: 0 -8px;
		}
	}
	.splitter::after {
		width: 44px;
		height: 4px;
		border-radius: 2px;
		background: var(--strong);
		content: '';
		opacity: 0.55;
	}
	.upright::after {
		width: 4px;
		height: 44px;
	}
	.splitter:is(:hover, :active, :focus-visible)::after {
		background: var(--accent);
		opacity: 1;
	}
	@media (max-width: 900px) {
		/* Everything is in one column there, which scrolls. */
		.splitter {
			width: auto;
			height: var(--gap);
			visibility: hidden;
		}
		.splitter::after {
			content: none;
		}
	}
</style>
