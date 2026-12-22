<script lang="ts">
	import '../app.css';
	import { getLocale } from '#lib/paraglide/runtime.js';

	let { children } = $props();
	document.documentElement.lang = getLocale();
</script>

{@render children()}
