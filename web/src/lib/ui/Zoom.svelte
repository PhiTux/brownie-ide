<script lang="ts">
	import { m } from '../paraglide/messages';
	import { zoom } from './zoom.svelte';
</script>

<div role="group" aria-label={m.zoom_title()}>
	<button type="button" aria-label={m.zoom_out()} title={m.zoom_out()} disabled={!zoom.smaller} onclick={() => zoom.step(-1)}>−</button>
	<button type="button" aria-label={m.zoom_in()} title={m.zoom_in()} disabled={!zoom.larger} onclick={() => zoom.step(1)}>+</button>
	<button type="button" class="percent" aria-label={m.zoom_reset({ percent: zoom.percent })} title={m.zoom_reset_title()} onclick={() => zoom.reset()}>{zoom.percent} %</button>
</div>

<style>
	div {
		position: absolute;
		z-index: 5;
		right: 16px;
		bottom: 14px;
		display: flex;
		overflow: hidden;
		border: 1px solid var(--button-line);
		border-radius: 10px;
		background: var(--button);
		box-shadow: var(--shadow);
	}
	button {
		min-width: 38px;
		height: 36px;
		padding: 0;
		border: 0;
		background: transparent;
		font-size: 18px;
		cursor: pointer;
	}
	button + button {
		border-left: 1px solid var(--button-line);
	}
	button:hover:not(:disabled) {
		background: var(--button-hover);
	}
	button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	button:focus-visible {
		outline-offset: -3px;
	}
	.percent {
		min-width: 64px;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
	}
</style>
