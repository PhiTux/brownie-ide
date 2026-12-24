<script lang="ts">
	let { crossed = false }: { crossed?: boolean } = $props();
</script>

<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.500 12C4.500 7.800 8 5.500 12 5.500s7.500 2.300 9.500 6.500c-2 4.200-5.500 6.500-9.500 6.500S4.500 16.200 2.500 12z" /><circle cx="12" cy="12" r="3" />{#if crossed}<path d="M4 20 20 4" />{/if}</svg>
