<script lang="ts" module>
	/** Whether the page itself has made the screen its own; what the browser does with F11 is not known here. */
	const screen = $state({ full: false });
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';

	/** Gives the page all of the screen, without the bars of the browser. leave: only there to end that. */
	let { leave = false }: { leave?: boolean } = $props();
	const text = $derived(screen.full ? m.fullscreen_off() : m.fullscreen_on());
	const update = () => (screen.full = !!document.fullscreenElement);
	update();

	async function toggle() {
		if (document.fullscreenElement) return document.exitFullscreen();
		await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
		// Where the browser allows it, Escape first closes menus and suggestions. Elsewhere it always ends the full screen.
		const { keyboard } = navigator as { keyboard?: { lock?: (keys: string[]) => Promise<void> } };
		await keyboard?.lock?.(['Escape']);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !document.fullscreenElement || document.querySelector('dialog[open], :popover-open')) return;
		// Others listen, too: whoever has used the key has said so by then.
		setTimeout(() => {
			if (!e.defaultPrevented && document.fullscreenElement) void document.exitFullscreen().catch(console.warn);
		});
	}
</script>

<svelte:document onfullscreenchange={update} />
<svelte:window {onkeydown} />

{#if document.fullscreenEnabled && (screen.full || !leave)}
	<button type="button" class="button plain" aria-label={text} title={text} onclick={() => void toggle().catch(console.warn)}>
		<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
			><path d={screen.full ? 'M6.500 2v4.500H2M11.500 2v4.500H16M6.500 16v-4.500H2M11.500 16v-4.500H16' : 'M2 6.500V2h4.500M16 6.500V2h-4.500M2 11.500V16h4.500M16 11.500V16h-4.500'} /></svg
		>
	</button>
{/if}

<style>
	button {
		padding: 0 12px;
	}
</style>
