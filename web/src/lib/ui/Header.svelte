<script lang="ts">
	import { asset } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '../paraglide/messages';
	import { account } from '../account/user.svelte';
	import FullScreen from './FullScreen.svelte';
	import SettingsButton from './SettingsButton.svelte';
	import SharingBar from './SharingBar.svelte';

	/** Every second part is in brackets: the letters that make the name. */
	const subtitle = m.app_subtitle().split(/[[\]]/);

	const links = $derived.by(() => {
		const { user } = account;
		if (!user) return [];
		const all = [];
		if (user.role === 'teacher') all.push({ id: '/', text: m.nav_my_projects() }, { id: '/tasks', text: m.nav_tasks() });
		if (account.isStaff) all.push({ id: '/courses', text: m.nav_courses() });
		if (user.role === 'student') all.push({ id: '/', text: m.nav_courses() }, { id: '/projects', text: m.nav_my_projects() });
		if (account.isStaff) all.push({ id: '/users', text: m.nav_users() });
		return all;
	});
</script>

<header>
	<div>
		<a class="home" href="#/" aria-label={m.app_overview()}><img src={asset('logo.webp')} alt="" width="40" height="40" /></a>
		{#if account.user}
			<nav>
				{#each links as link (link.id)}<a href="#{link.id}" aria-current={page.route.id === link.id || (link.id !== '/' && page.route.id?.startsWith(link.id)) ? 'page' : undefined}>{link.text}</a>{/each}
			</nav>
		{:else}
			<strong>Brownie</strong>
			<span class="subtitle">{#each subtitle as part, i (i)}{#if i % 2}<b>{part}</b>{:else}{part}{/if}{/each}</span>
		{/if}
		<span class="space"></span>
		{#if !account.user && account.server}<a class="button" href={account.setup ? '#/setup' : '#/login'}>{account.setup ? m.setup_title() : m.action_login()}</a>{/if}
		<FullScreen leave />
		<SettingsButton />
	</div>
</header>
<div class="sharing"><SharingBar /></div>
{#if __VERSION__}<small>Brownie {__VERSION__}</small>{/if}

<style>
	header {
		border-bottom: 1px solid var(--line);
		background: var(--surface);
	}
	.sharing {
		max-width: 1400px;
		margin: 0 auto;
		padding: 14px 32px 0;
	}
	.sharing:not(:has(p)) {
		display: none;
	}
	header > div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		max-width: 1400px;
		margin: 0 auto;
		padding: 10px 32px;
	}
	/* At the end of the page, in the space that every page leaves there. */
	small {
		position: absolute;
		right: 12px;
		bottom: 3px;
		color: var(--muted);
		font-size: 13px;
		line-height: 18px;
	}
	.home {
		display: inline-flex;
	}
	strong {
		font-size: 20px;
	}
	.subtitle {
		color: var(--muted);
		font-size: 15px;
	}
	.subtitle b {
		color: light-dark(#8a4b22, #e8b088);
		font-weight: 800;
	}
	.space {
		flex: 1;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0 22px;
		margin-left: 12px;
	}
	nav a {
		display: inline-flex;
		min-height: 44px;
		align-items: center;
		color: var(--muted);
		font-weight: 500;
		text-decoration: none;
	}
	nav a:hover {
		color: var(--ink);
	}
	nav a[aria-current] {
		color: var(--ink);
		font-weight: 700;
	}
	@media (max-width: 600px) {
		header > div {
			padding: 8px 18px;
		}
		.subtitle {
			display: none;
		}
	}
</style>
