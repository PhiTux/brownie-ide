<script lang="ts">
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import { getLocale, type Locale } from '../paraglide/runtime';
	import Gear from './icons/Gear.svelte';
	import Menu, { type MenuContent, type MenuItem } from './Menu.svelte';
	import { scopes, setLanguage, theme, type Theme } from './theme.svelte';

	/** The name of the user, with everything about the account and the app behind it. */
	let { main = [], leaving }: { main?: MenuItem[]; /** Comes before logging out. */ leaving?: () => Promise<unknown> } = $props();
	let anchor = $state.raw<HTMLElement | null>(null);

	const content = $derived<Omit<MenuContent, 'anchor'>>({
		label: m.settings_title(),
		main,
		choices: [
			{
				title: m.settings_language(),
				options: [
					{ value: 'de', text: 'Deutsch' },
					{ value: 'en', text: 'English' }
				],
				current: getLocale(),
				choose: async (language) => {
					// First the profile, which would otherwise change it back.
					await account.saveSettings({ language: language as Locale });
					setLanguage(language as Locale);
				}
			},
			{
				title: m.settings_theme(),
				options: [
					{ value: 'light', text: m.action_light() },
					{ value: 'dark', text: m.action_dark() },
					{ value: 'system', text: m.settings_theme_system() }
				],
				current: theme.choice,
				choose: (choice) => {
					theme.set(choice as Theme);
					void account.saveSettings({ theme: choice as Theme });
				}
			},
			{
				title: m.settings_scopes(),
				options: [
					{ value: 'on', text: m.settings_on() },
					{ value: 'off', text: m.settings_off() }
				],
				current: scopes.shown ? 'on' : 'off',
				choose: (choice) => {
					scopes.set(choice === 'on');
					void account.saveSettings({ scopes: choice === 'on' });
				}
			}
		],
		more: account.user
			? [
					...(account.user.hasPassword ? [{ text: m.account_password(), run: () => (location.hash = '#/password') }] : []),
					...(account.external.includes('iserv') && !account.user.external.includes('iserv')
						? [
								{
									text: m.iserv_connect(),
									run: async () => {
										await leaving?.();
										location.assign('api/signin/iserv?connect=1');
									}
								}
							]
						: []),
					...(account.external.includes('ldap') && !account.user.external.includes('ldap') ? [{ text: m.ldap_connect(), run: () => (location.hash = '#/connect/ldap') }] : []),
					{
						text: m.action_logout(),
						run: async () => {
							await leaving?.();
							await account.logOut();
						}
					}
				]
			: []
	});
</script>

<button type="button" class="button" aria-haspopup="menu" title={m.settings_title()} onclick={(e) => (anchor = e.currentTarget)}>
	{#if account.user}<span class="name">{account.user.name}</span><span class="line" aria-hidden="true"></span>{/if}
	<Gear /><span class="sr-only">{m.settings_title()}</span>
</button>
{#if anchor}<Menu {...content} {anchor} onclose={() => (anchor = null)} />{/if}

<style>
	button {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 0 12px;
	}
	.name {
		max-width: 220px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.line {
		width: 1px;
		height: 20px;
		background: var(--strong);
	}
</style>
