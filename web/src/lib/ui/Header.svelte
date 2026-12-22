<script lang="ts">
	import { asset } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '../paraglide/messages';
	import { account } from '../account/user.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import SharingBar from './SharingBar.svelte';
	import { theme, toggleLanguage } from './theme.svelte';

	const links = $derived.by(() => {
		const { user } = account;
		if (!user) return [];
		const all = [];
		if (user.role === 'teacher') all.push({ id: '/tasks', text: m.nav_tasks() });
		if (account.isStaff) all.push({ id: '/courses', text: m.nav_courses() });
		if (user.role === 'student') all.push({ id: '/', text: m.nav_overview() });
		if (account.isStaff) all.push({ id: '/users', text: m.nav_users() });
		if (user.role === 'teacher') all.push({ id: '/', text: m.nav_my_projects() });
		return all;
	});
	let menu = $state.raw<MenuContent | null>(null);
	const openMenu = (anchor: HTMLElement) => {
		menu = {
			label: account.user!.name,
			anchor,
			main: [
				{ text: m.account_password(), run: () => (location.hash = '#/password') },
				{ text: m.action_logout(), run: () => void account.logOut() }
			]
		};
	};
</script>

<header>
	<div>
		<a class="home" href="#/" aria-label={m.app_overview()}><img src={asset('logo.webp')} alt="" width="40" height="40" /></a>
		{#if account.user}
			<nav>
				{#each links as link (link.id)}<a href="#{link.id}" aria-current={page.route.id === link.id || (link.id !== '/' && page.route.id?.startsWith(link.id)) ? 'page' : undefined}>{link.text}</a>{/each}
			</nav>
		{:else}
			<strong>BROWNIE</strong>
			<span class="subtitle">{m.app_subtitle()}</span>
		{/if}
		<span class="space"></span>
		<button type="button" class="button plain" onclick={toggleLanguage}>{m.action_language()}</button>
		<button type="button" class="button plain" onclick={theme.toggle}>{theme.dark ? m.action_light() : m.action_dark()}</button>
		{#if account.user}
			<button type="button" class="button" aria-haspopup="menu" onclick={(e) => openMenu(e.currentTarget)}>{account.user.name}</button>
		{:else if account.server}
			<a class="button" href={account.setup ? '#/setup' : '#/login'}>{account.setup ? m.setup_title() : m.action_login()}</a>
		{/if}
	</div>
</header>
<div class="sharing"><SharingBar /></div>
{#if menu}<Menu {...menu} onclose={() => (menu = null)} />{/if}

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
