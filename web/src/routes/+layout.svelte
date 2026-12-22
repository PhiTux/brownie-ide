<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { account } from '#lib/account/user.svelte.js';
	import Password from './password/+page.svelte';

	let { children } = $props();
	document.documentElement.lang = getLocale();
	void account.refresh();
	// Pages for people with an account, and what comes instead without one.
	const needsLogin = $derived(!account.user && /^\/(s|users|password|courses|tasks)(\/|$)/.test(page.route.id ?? ''));
	$effect(() => {
		if (!account.ready) return;
		if (needsLogin) {
			sessionStorage.setItem('after-login', location.hash);
			location.replace('#/login');
		}
	});
</script>

{#if account.ready && !needsLogin}
	{#if account.user?.temporary}<Password />{:else}{@render children()}{/if}
{/if}
