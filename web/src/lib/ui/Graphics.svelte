<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { PythonWorkspace } from '../python/workspace.svelte';
	import Close from './icons/Close.svelte';
	import Screen from './Screen.svelte';

	/** The window of a program and the plots it has made. */
	let { workspace }: { workspace: PythonWorkspace } = $props();
	/** null: the window; otherwise the key of a plot. */
	let chosen = $state<number | null>(null);
	let large = $state(false);
	let screen = $state<Screen>();
	const touch = matchMedia('(any-pointer: coarse)').matches;
	const still = $derived(workspace.still);
	const hasWindow = $derived(!!workspace.picture || !!still);
	const plot = $derived(still ? undefined : (workspace.plots.find((plot) => plot.key === chosen) ?? (hasWindow ? undefined : workspace.plots.at(-1))));

	// What has just been made is what one wants to see.
	const newest = $derived(workspace.plots.at(-1)?.key ?? null);
	$effect(() => {
		chosen = newest;
	});
	$effect(() => {
		if (workspace.picture) chosen = null;
	});

	const title = $derived(plot ? plot.title || m.python_plot() : workspace.caption || m.python_window());
	const nameOf = (index: number) => workspace.plots[index].title || m.python_plot_number({ number: index + 1 });

	/** A program may ask first whether to end. Not running, it has no say. */
	function close() {
		large = false;
		if (plot) workspace.closeGraphics();
		else workspace.closeWindow();
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (!large || e.key !== 'Escape') return;
		large = false;
		e.preventDefault();
	}}
/>

<section class={['card', { large }]} aria-label={m.python_graphics()}>
	<header>
		{#if workspace.plots.length > (hasWindow ? 0 : 1) && !still}
			<nav aria-label={m.python_graphics()}>
				{#if hasWindow}<button type="button" aria-current={plot ? undefined : 'true'} onclick={() => (chosen = null)}>{workspace.caption || m.python_window()}</button>{/if}
				{#each workspace.plots as { key }, i (key)}<button type="button" aria-current={plot?.key === key ? 'true' : undefined} onclick={() => (chosen = key)}>{nameOf(i)}</button>{/each}
			</nav>
		{:else}<h2>{title}</h2>{/if}
		{#if plot}<a class="button plain small" href={plot.url} download="{plot.title || m.python_plot()}.png">{m.action_save()}</a>{/if}
		{#if touch && !plot && !still && workspace.live}
			<!-- The field must keep the focus, to be able to give it back. -->
			<button type="button" class="button plain small" aria-label={m.python_keyboard()} title={m.python_keyboard()} onpointerdown={(e) => e.preventDefault()} onmousedown={(e) => e.preventDefault()} onclick={() => screen?.toggleKeyboard()}
				><svg width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 3h13a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 1 11.500v-7A1.500 1.500 0 0 1 2.500 3M4.500 6.500h0M7.500 6.500h0M10.500 6.500h0M13.500 6.500h0M6 10h6" /></svg></button
			>
		{/if}
		<button type="button" class="button plain small" aria-pressed={large} aria-label={large ? m.python_smaller() : m.python_larger()} title={large ? m.python_smaller() : m.python_larger()} onclick={() => (large = !large)}
			><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={large ? 'M14 6h-4V2M2 10h4v4M10 6l4-4M6 10l-4 4' : 'M10 2h4v4M6 14H2v-4M14 2 9.500 6.500M2 14l4.500-4.500'} /></svg></button
		>
		{#if !still}<button type="button" class="button plain small" aria-label={m.python_window_close()} title={m.python_window_close()} onclick={close}><Close /></button>{/if}
	</header>
	{#if plot}<div class="plot"><img src={plot.url} alt={plot.title || m.python_plot()} /></div>
	{:else}
		<Screen bind:this={screen} {touch} picture={workspace.picture} {still} label={title} cursor={workspace.cursor} live={workspace.live && !still} {large} focused={workspace.running === 'program'} send={(event) => workspace.send(event)} />
	{/if}
</section>

<style>
	section {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow: hidden;
	}
	.large {
		position: fixed;
		z-index: 20;
		inset: 10px;
	}
	header {
		display: flex;
		min-height: var(--bar);
		flex: none;
		align-items: center;
		gap: 6px;
		padding: 0 8px 0 20px;
		border-bottom: 1px solid var(--line);
	}
	h2 {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		font-size: 16px;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	nav {
		display: flex;
		min-width: 0;
		flex: 1;
		margin-left: -14px;
		overflow-x: auto;
	}
	nav button {
		min-height: var(--bar);
		flex: none;
		padding: 0 14px;
		border: 0;
		border-bottom: 3px solid transparent;
		background: transparent;
		cursor: pointer;
	}
	nav button:hover {
		background: var(--hover);
	}
	nav button:focus-visible {
		outline-offset: -3px;
	}
	nav button[aria-current] {
		border-bottom-color: var(--accent);
		font-weight: 700;
	}
	.plot {
		display: flex;
		min-height: 0;
		flex: 1;
		align-items: center;
		justify-content: center;
		background: #fff;
	}
	.plot img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	.large .plot img {
		width: 100%;
		height: 100%;
	}
</style>
