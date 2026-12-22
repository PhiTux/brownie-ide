<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account, type User } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { dayOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import Menu, { type MenuContent } from '#lib/ui/Menu.svelte';
	import More from '#lib/ui/icons/More.svelte';
	import NewUsersDialog from '#lib/ui/NewUsersDialog.svelte';
	import Passwords, { type Credentials } from '#lib/ui/Passwords.svelte';
	import UserDialog from '#lib/ui/UserDialog.svelte';

	let users = $state.raw<User[]>([]);
	let problem = $state('');
	/** Who gets the tasks of a teacher that is to be deleted. */
	let heir = $state('');
	let search = $state('');
	let role = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new' } | { kind: 'edit' | 'delete'; user: User } | { kind: 'passwords'; people: Credentials[] } | null>(null);
	const close = () => (dialog = null);
	const me = $derived(account.user!);

	async function run(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
		await refresh();
	}
	async function refresh() {
		try {
			users = await api<User[]>('GET', 'users');
		} catch (error) {
			problem = explain(error);
		}
	}
	void refresh();

	const roles = { admin: m.role_admin, teacher: m.role_teacher, student: m.role_student };
	const shown = $derived(users.filter((u) => (!role || u.role === role) && `${u.name} ${u.login}`.toLowerCase().includes(search.trim().toLowerCase())));
	const manages = (user: User) => user.id !== me.id && (me.admin || user.role === 'student');

	function openMenu(user: User, anchor: HTMLElement) {
		menu = {
			label: user.name,
			anchor,
			main: [
				{ text: m.user_edit(), run: () => (dialog = { kind: 'edit', user }) },
				{
					text: m.user_new_password(),
					run: () =>
						void run(async () => {
							const { password } = await api<{ password: string }>('POST', `users/${user.id}/password`);
							dialog = { kind: 'passwords', people: [{ name: user.name, login: user.login, password }] };
						})
				},
				{ text: user.disabled ? m.user_enable() : m.user_disable(), run: () => void run(() => api('PATCH', `users/${user.id}`, { disabled: !user.disabled })) },
				{ text: m.action_delete(), danger: true, run: () => {
						heir = users.find((u) => u.role === 'teacher' && u.id !== user.id)?.id ?? '';
						dialog = { kind: 'delete', user };
					} }
			]
		};
	}
</script>

<svelte:head><title>{m.nav_users()} – BROWNIE</title></svelte:head>
<Header />
<main class="page-main">
	<div class="page-head">
		<h1>{m.nav_users()}</h1>
		<button type="button" class="button primary" onclick={() => (dialog = { kind: 'new' })}>{m.user_new()}</button>
	</div>
	<div class="filter">
		<input class="input" type="search" placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
		<select class="input" aria-label={m.user_role()} bind:value={role}>
			<option value="">{m.role_all()}</option>
			{#each Object.entries(roles) as [id, text] (id)}<option value={id}>{text()}</option>{/each}
		</select>
	</div>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	<div class="table">
		<table>
			<thead>
				<tr><th scope="col">{m.user_name()}</th><th scope="col">{m.login_name()}</th><th scope="col">{m.user_role()}</th><th scope="col">{m.user_seen()}</th><th scope="col"><span class="sr-only">{m.user_actions()}</span></th></tr>
			</thead>
			<tbody>
				{#each shown as user (user.id)}
					<tr class={{ disabled: user.disabled }}>
						<th scope="row">{user.name}</th>
						<td>{user.login}</td>
						<td>{roles[user.role]()}{user.admin && user.role !== 'admin' ? `, ${m.role_admin()}` : ''}{user.disabled ? ` (${m.user_disabled()})` : ''}</td>
						<td class="muted">{user.seen ? dayOf(user.seen) : m.user_never()}</td>
						<td class="more">{#if manages(user)}<button type="button" class="button plain" aria-label={m.project_more({ name: user.name })} aria-haspopup="menu" onclick={(e) => openMenu(user, e.currentTarget)}><More /></button>{/if}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</main>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NewUsersDialog
		roles={me.admin ? ['student', 'teacher', 'admin'] : ['student']}
		create={async (list) => {
			const people = await api<Credentials[]>('POST', 'users', list);
			await refresh();
			dialog = { kind: 'passwords', people };
		}}
		onclose={close}
	/>
{:else if dialog?.kind === 'edit'}
	<UserDialog user={dialog.user} onsaved={refresh} onclose={close} />
{:else if dialog?.kind === 'delete'}
	{const { user } = $derived(dialog)}
	<ConfirmDialog title={m.user_delete()} text={m.user_delete_text({ name: user.name })} onconfirm={() => run(() => api('DELETE', `users/${user.id}${user.role === 'teacher' ? `?tasks=${heir}` : ''}`))} onclose={close}>
		{#if user.role === 'teacher'}
			<label class="field">
				{m.user_heir()}
				<select class="input" bind:value={heir}>{#each users.filter((u) => u.role === 'teacher' && u.id !== user.id) as other (other.id)}<option value={other.id}>{other.name}</option>{/each}</select>
			</label>
		{/if}
	</ConfirmDialog>
{:else if dialog?.kind === 'passwords'}
	<Passwords people={dialog.people} onclose={close} />
{/if}

<style>
	.filter {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.disabled {
		color: var(--muted);
	}
	.more {
		width: 60px;
		padding-block: 2px;
	}
</style>
