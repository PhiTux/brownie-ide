<script lang="ts">
	import type { Picture, WindowEvent } from '../python/shared';
	import type { Still } from '../python/workspace.svelte';

	/** What a window of a program shows, now or at a step of a recorded run. */
	interface Props {
		picture: Picture | null;
		/** Shown instead. */
		still: Still | null;
		label: string;
		cursor?: string;
		/** Whether the program takes what the user does. */
		live: boolean;
		/** Whether a small picture may become larger than it is. */
		large?: boolean;
		/** Whether the keys are to go there as soon as it is there. */
		focused: boolean;
		send: (event: WindowEvent) => void;
	}
	let { picture, still, label, cursor = 'default', live, large = false, focused, send }: Props = $props();
	let canvas = $state<HTMLCanvasElement>();
	let area = $state({ width: 0, height: 0 });
	const size = $derived(still ?? picture ?? { width: 1, height: 1 });
	const scale = $derived(Math.min(area.width / size.width, area.height / size.height, large ? 8 : 1) || 1);

	$effect(() => {
		if (!canvas) return;
		const context = canvas.getContext('2d')!;
		const image = context.createImageData(size.width, size.height);
		if (still) {
			for (let from = 0, to = 0; from < still.pixels.length; to += 4) {
				image.data[to] = still.pixels[from++];
				image.data[to + 1] = still.pixels[from++];
				image.data[to + 2] = still.pixels[from++];
				image.data[to + 3] = 255;
			}
			context.putImageData(image, 0, 0);
			return;
		}
		const shown = picture;
		if (!shown) return;
		let number = -1;
		let frame = requestAnimationFrame(function draw() {
			frame = requestAnimationFrame(draw);
			if (shown.number === number) return;
			number = shown.number;
			shown.take(image.data);
			context.putImageData(image, 0, 0);
		});
		return () => cancelAnimationFrame(frame);
	});
	$effect(() => {
		// A new window, but not each new picture of it.
		if (picture && focused && canvas) canvas.focus({ preventScroll: true });
	});

	const keys = (e: KeyboardEvent | MouseEvent) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
	/** Keys that are of the browser also while one plays. */
	const isOfBrowser = (e: KeyboardEvent) => ['F5', 'F11', 'F12'].includes(e.key) || ((e.ctrlKey || e.metaKey) && !e.altKey && ['r', 't', 'w', 'n', '+', '-', '0'].includes(e.key.toLowerCase()));

	function key(type: 'keydown' | 'keyup', e: KeyboardEvent) {
		if (!live || e.isComposing || isOfBrowser(e)) return;
		e.preventDefault();
		// Not to the IDE, which has keys of its own.
		e.stopPropagation();
		// SDL knows a letter by the place it has on an American keyboard.
		const code = /^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.code;
		const keyCode = /^[a-z]$/i.test(e.key) ? e.key.toUpperCase().charCodeAt(0) : e.keyCode;
		send({ type, key: e.key, code, keyCode, location: e.location, repeat: e.repeat, keys: keys(e) });
	}

	function mouse(type: 'mousemove' | 'mousedown' | 'mouseup' | 'mouseenter' | 'mouseleave', e: PointerEvent) {
		const rect = canvas!.getBoundingClientRect();
		send({
			type,
			x: Math.floor((e.clientX - rect.left) / scale),
			y: Math.floor((e.clientY - rect.top) / scale),
			dx: Math.round(e.movementX / scale),
			dy: Math.round(e.movementY / scale),
			button: Math.max(0, e.button),
			buttons: e.buttons,
			keys: keys(e)
		});
	}
	function down(e: PointerEvent) {
		canvas!.focus({ preventScroll: true });
		if (!live) return;
		e.preventDefault();
		canvas!.setPointerCapture(e.pointerId);
		// A finger comes from nowhere.
		if (e.pointerType !== 'mouse') mouse('mousemove', e);
		mouse('mousedown', e);
	}
	function wheel(e: WheelEvent) {
		if (!live || e.ctrlKey || e.metaKey) return;
		e.preventDefault();
		const by = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
		const rect = canvas!.getBoundingClientRect();
		send({ type: 'wheel', dx: e.deltaX * by, dy: e.deltaY * by, x: Math.floor((e.clientX - rect.left) / scale), y: Math.floor((e.clientY - rect.top) / scale), keys: keys(e) });
	}
	/** Svelte would listen passively, and the page would scroll. */
	function wheeled(canvas: HTMLCanvasElement) {
		canvas.addEventListener('wheel', wheel, { passive: false });
		return () => canvas.removeEventListener('wheel', wheel);
	}
</script>

<div class="area" bind:clientWidth={null, (width) => (area.width = width!)} bind:clientHeight={null, (height) => (area.height = height!)}>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_no_interactive_element_to_noninteractive_role (what is in it is up to the program) -->
	<canvas
		bind:this={canvas}
		{@attach wheeled}
		width={size.width}
		height={size.height}
		style:width="{Math.max(1, Math.floor(size.width * scale))}px"
		style:height="{Math.max(1, Math.floor(size.height * scale))}px"
		style:cursor={live ? cursor : 'default'}
		tabindex="0"
		role="application"
		aria-label={label}
		onpointerdown={down}
		onpointermove={(e) => live && mouse('mousemove', e)}
		onpointerup={(e) => live && mouse('mouseup', e)}
		onpointercancel={(e) => live && mouse('mouseup', e)}
		onpointerenter={(e) => live && mouse('mouseenter', e)}
		onpointerleave={(e) => live && mouse('mouseleave', e)}
		oncontextmenu={(e) => e.preventDefault()}
		onkeydown={(e) => key('keydown', e)}
		onkeyup={(e) => key('keyup', e)}
		onfocus={() => live && send({ type: 'focus' })}
		onblur={() => live && send({ type: 'blur' })}
	></canvas>
</div>

<style>
	.area {
		display: flex;
		min-width: 0;
		min-height: 0;
		flex: 1;
		align-items: center;
		justify-content: center;
		overflow: hidden;
	}
	canvas {
		flex: none;
		touch-action: none;
		user-select: none;
	}
	canvas:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
</style>
