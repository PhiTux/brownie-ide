<script lang="ts">
	import { asset } from '$app/paths';
	import { m } from '../paraglide/messages';

	let { text }: { text: string } = $props();
</script>

<main>
	<img src={asset('logo.webp')} alt="" width="64" height="64" />
	<p role="status">{text}</p>
	<a href="#/">{m.app_overview()}</a>
</main>

<style>
	main {
		display: flex;
		min-height: 100dvh;
		padding: 24px;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 16px;
		text-align: center;
	}
</style>
