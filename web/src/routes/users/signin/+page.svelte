<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Header from '#lib/ui/Header.svelte';
	import IServSettings from '#lib/ui/IServSettings.svelte';
	import LdapSettings from '#lib/ui/LdapSettings.svelte';
	import SchoolSettings from '#lib/ui/SchoolSettings.svelte';
</script>

<svelte:head><title>{m.signin_title()} – Brownie</title></svelte:head>
<Header />
<main class="page-main">
	<div>
		<p><a href="#/users">{m.nav_users()}</a></p>
		<h1>{m.signin_title()}</h1>
	</div>
	<SchoolSettings />
	<p>{m.signin_text()}</p>
	<IServSettings />
	<LdapSettings />
</main>

<style>
	main {
		max-width: 800px;
	}
</style>
