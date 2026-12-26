<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account, type User, externalNames, type External } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import { byName, type Course } from '#lib/account/teaching.js';
	import Combobox from '#lib/ui/Combobox.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import CoursesDialog from '#lib/ui/CoursesDialog.svelte';
	import { dateOf, dayOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import Menu, { type MenuContent } from '#lib/ui/Menu.svelte';
	import More from '#lib/ui/icons/More.svelte';
	import Plus from '#lib/ui/icons/Plus.svelte';
	import Names from '#lib/ui/Names.svelte';
	import NewUsersDialog from '#lib/ui/NewUsersDialog.svelte';
	import NoteDialog from '#lib/ui/NoteDialog.svelte';
	import PasswordDialog from '#lib/ui/PasswordDialog.svelte';
	import Passwords, { type Credentials } from '#lib/ui/Passwords.svelte';
	import UserDialog from '#lib/ui/UserDialog.svelte';
	import { noFill } from '#lib/ui/noFill.js';

	/** courses: the ids of those they learn or teach in. note: what teachers and administrators have written down about them. */
	type Listed = User & { courses: string[]; note: string };
	let users = $state.raw<Listed[]>([]);
	let everyCourse = $state.raw<Course[]>([]);
	/** Those of now, without the archived ones. */
	const courses = $derived(everyCourse.filter((c) => !c.archived));
	let problem = $state('');
	/** By course: the teacher who gets it when its only one is deleted, or 'delete'. */
	let next = $state<Record<string, string>>({});
	let search = $state('');
	let role = $state('');
	let course = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new' } | { kind: 'edit'; user: User } | { kind: 'separate'; user: User; from: External } | { kind: 'note' | 'password' | 'delete' | 'courses'; people: Listed[] } | { kind: 'passwords'; people: Credentials[] } | null>(null);
	const close = () => (dialog = null);
	const me = $derived(account.user!);

	/** With checkboxes, to do something with several at once. */
	let selecting = $state(false);
	let selected = $state<string[]>([]);
	/** They stay selected when a search hides them. */
	const picked = $derived(users.filter((u) => selected.includes(u.id)));
	const managed = $derived(picked.filter((u) => manages(u)));
	/** Accounts that are only for administrators are in no courses. */
	const inCourses = (user: User) => user.role !== 'admin';
	const learners = $derived(picked.filter(inCourses));
	let progress = $state.raw<{ done: number; all: number } | null>(null);

	/** One after the other. Who fails does not keep the others from it, and stays selected. */
	async function forEach(people: Listed[], what: (person: Listed) => Promise<unknown>) {
		problem = '';
		const failed: string[] = [];
		const problems: string[] = [];
		progress = { done: 0, all: people.length };
		for (const person of people) {
			try {
				await what(person);
			} catch (error) {
				failed.push(person.id);
				problems.push(people.length > 1 ? `${person.name}: ${explain(error)}` : explain(error));
			}
			progress = { done: progress.done + 1, all: people.length };
		}
		progress = null;
		await refresh();
		if (failed.length && selecting) selected = failed;
		if (problems.length) problem = problems.join(' ');
	}
	async function setPasswords(people: Listed[], password?: string) {
		close();
		const made: Credentials[] = [];
		await forEach(people, async ({ id, name, login }) => {
			const answer = await api<{ password: string }>('POST', `users/${id}/password`, { password });
			made.push({ name, login, password: answer.password });
		});
		if (made.length) dialog = { kind: 'passwords', people: made };
	}
	async function changeCourses(person: Listed, add: string[], remove: string[]) {
		for (const id of add) {
			if (person.courses.includes(id)) continue; // a substitute stays one
			if (person.role === 'teacher') await api('PUT', `courses/${id}/teachers/${person.id}`, { substitute: false });
			else await api('POST', `courses/${id}/members`, { users: [person.id] });
		}
		for (const id of remove) if (person.courses.includes(id)) await api('DELETE', `courses/${id}/${person.role === 'teacher' ? 'teachers' : 'members'}/${person.id}`);
	}
	function askDelete(people: Listed[]) {
		next = {};
		dialog = { kind: 'delete', people };
	}
	const teachersOf = (course: Course) => users.filter((u) => u.role === 'teacher' && u.courses.includes(course.id));
	async function refresh() {
		try {
			const [people, all] = await Promise.all([api<typeof users>('GET', 'users'), api<Course[]>('GET', 'courses')]);
			users = people;
			selected = selected.filter((id) => people.some((u) => u.id === id));
			everyCourse = all;
		} catch (error) {
			problem = explain(error);
		}
	}
	void refresh();

	const roles = { admin: m.role_admin, teacher: m.role_teacher, student: m.role_student };
	const shown = $derived(users.filter((u) => (!role || u.role === role || (role === 'admin' && u.admin)) && (!course || u.courses.includes(course)) && `${u.name} ${u.login} ${u.note}`.toLowerCase().includes(search.trim().toLowerCase())));

	// Those made together go by their names.
	const minute = (time: number) => Math.floor(time / 60_000);
	const coursesOf = (user: Listed) => courses.filter((c) => user.courses.includes(c.id));
	const rank = (user: User) => (user.role === 'admin' ? 0 : user.role === 'student' ? 3 : user.admin ? 1 : 2);
	const placesOf = (user: Listed) => coursesOf(user).map((c) => c.name).join(', ');
	/** down: the largest comes first, when the column is chosen. */
	const columns: { id: string; text: () => string; down?: boolean; compare: (a: Listed, b: Listed) => number }[] = [
		{ id: 'name', text: m.user_name, compare: () => 0 },
		{ id: 'login', text: m.login_name, compare: (a, b) => byName(a.login, b.login) },
		{ id: 'role', text: m.user_role, compare: (a, b) => rank(a) - rank(b) },
		{ id: 'courses', text: m.nav_courses, compare: (a, b) => byName(placesOf(a), placesOf(b)) },
		{ id: 'created', text: m.user_created, down: true, compare: (a, b) => minute(a.created) - minute(b.created) },
		{ id: 'seen', text: m.user_seen, down: true, compare: (a, b) => a.seen - b.seen }
	];
	let order = $state({ by: 'created', down: true });
	const sorted = $derived.by(() => {
		const { compare } = columns.find((column) => column.id === order.by)!;
		const direction = order.down ? -1 : 1;
		const names = order.by === 'name' ? direction : 1;
		return shown.toSorted((a, b) => direction * compare(a, b) || names * byName(a.name, b.name));
	});

	const manages = (user: User) => user.id !== me.id && (me.admin || user.role === 'student');

	function openMenu(user: Listed, anchor: HTMLElement) {
		menu = {
			label: user.name,
			anchor,
			main: [
				{ text: m.note(), run: () => (dialog = { kind: 'note', people: [user] }) },
				...(manages(user) ? managing(user) : [])
			]
		};
	}
	const managing = (user: Listed): MenuContent['main'] => [
		{ text: m.user_edit(), run: () => (dialog = { kind: 'edit', user }) },
		{ text: m.user_new_password(), run: () => (dialog = { kind: 'password', people: [user] }) },
		...user.external.map((from) => ({ text: m.external_separate({ from: externalNames[from]() }), run: () => void (dialog = { kind: 'separate', user, from }) })),
		{ text: user.disabled ? m.user_enable() : m.user_disable(), run: () => void forEach([user], () => api('PATCH', `users/${user.id}`, { disabled: !user.disabled })) },
		{ text: m.action_delete(), danger: true, run: () => askDelete([user]) }
	];
</script>

<svelte:head><title>{m.nav_users()} – Brownie</title></svelte:head>
<div class="screen">
	<Header />
	<main class="page-main">
		<div class="page-head">
			<h1>{m.nav_users()}</h1>
			<div class="filter">
				<button
					type="button"
					class="button"
					disabled={!!progress}
					onclick={() => {
						selecting = !selecting;
						selected = [];
					}}>{selecting ? m.select_end() : m.select_begin()}</button
				>
				{#if me.admin}<a class="button" href="#/users/signin">{m.signin_title()}</a>{/if}
				<button type="button" class="button primary" onclick={() => (dialog = { kind: 'new' })}>{m.user_new()}</button>
			</div>
		</div>
		<div class="filter">
			<input class="input" type="search" {...noFill} placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
			<select class="input" aria-label={m.user_role()} bind:value={role}>
				<option value="">{m.role_all()}</option>
				{#each Object.entries(roles) as [id, text] (id)}<option value={id}>{text()}</option>{/each}
			</select>
			<select class="input" aria-label={m.course_name()} bind:value={course}>
				<option value="">{m.course_all()}</option>
				{#each courses as c (c.id)}<option value={c.id}>{c.name}{c.year && ` (${c.year})`}</option>{/each}
			</select>
		</div>
		{#if selecting}
			{const hidden = $derived(picked.filter((u) => !shown.includes(u)).length)}
			<div class="filter bar" role="group" aria-label={m.select_actions()}>
				<span role="status">{progress ? m.select_progress(progress) : m.select_count({ count: picked.length })}{!progress && hidden ? ` ${m.select_hidden({ count: hidden })}` : ''}</span>
				<button type="button" class="button" disabled={!picked.length || !!progress} onclick={() => (dialog = { kind: 'note', people: picked })}>{m.note()}</button>
				{#if courses.length}<button type="button" class="button" disabled={!learners.length || !!progress} onclick={() => (dialog = { kind: 'courses', people: learners })}>{m.nav_courses()}</button>{/if}
				<button type="button" class="button" disabled={!managed.length || !!progress} onclick={() => (dialog = { kind: 'password', people: managed })}>{m.user_new_password()}</button>
				<button type="button" class="button danger" disabled={!managed.length || !!progress} onclick={() => askDelete(managed)}>{m.action_delete()}</button>
				{#if picked.length > managed.length}<span class="muted">{m.select_not_managed({ names: picked.filter((u) => !manages(u)).map((u) => u.name).join(', ') })}</span>{/if}
				{#if courses.length && picked.length > learners.length}<span class="muted">{m.courses_not_admins({ names: picked.filter((u) => !inCourses(u)).map((u) => u.name).join(', ') })}</span>{/if}
			</div>
		{/if}
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		<div class="list"><div class="table">
			<table>
				<thead>
					<tr>
						{#if selecting}
							{const all = $derived(shown.length > 0 && shown.every((u) => selected.includes(u.id)))}
							<th scope="col" class="select">
								<label><input
									type="checkbox"
									aria-label={m.select_all()}
									disabled={!!progress}
									checked={all}
									indeterminate={!all && shown.some((u) => selected.includes(u.id))}
									onchange={() => {
										const ids = shown.map((u) => u.id);
										const others = selected.filter((id) => !ids.includes(id));
										selected = all ? others : [...others, ...ids];
									}}
								/></label>
							</th>
						{/if}
						{#each columns as { id, text, down } (id)}
							{const on = $derived(order.by === id)}
							<th scope="col" aria-sort={on ? (order.down ? 'descending' : 'ascending') : undefined}><button type="button" onclick={() => (order = { by: id, down: on ? !order.down : !!down })}>{text()}{#if on}<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d={order.down ? 'M2 4 6 8 10 4' : 'M2 8 6 4 10 8'} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>{/if}</button></th>
						{/each}
						<th scope="col"><span class="sr-only">{m.user_actions()}</span></th></tr>
				</thead>
				<tbody>
					{#each sorted as user (user.id)}
						<tr class={{ disabled: user.disabled }}>
							{#if selecting}<td class="select"><label><input type="checkbox" aria-label={user.name} disabled={!!progress} checked={selected.includes(user.id)} onchange={(e) => (selected = e.currentTarget.checked ? [...selected, user.id] : selected.filter((id) => id !== user.id))} /></label></td>{/if}
							<th scope="row">
								{user.name}
								{#if user.note}<button type="button" class="note" title={user.note} aria-label={`${m.note_for({ name: user.name })}: ${user.note}`} onclick={() => (dialog = { kind: 'note', people: [user] })}>{user.note}</button>{/if}
							</th>
							<td>{user.login}{#if user.external.length}{' '}<span class="muted">({user.external.map((kind) => externalNames[kind]()).join(', ')})</span>{/if}</td>
							<td>{roles[user.role]()}{user.admin && user.role !== 'admin' ? `, ${m.role_admin()}` : ''}{user.disabled ? ` (${m.user_disabled()})` : ''}</td>
							<td>{#each coursesOf(user) as c, i (c.id)}{i ? ', ' : ''}<a href="#/courses/{c.id}" title={c.year}>{c.name}</a>{/each}{#if courses.length && inCourses(user)}<button type="button" class="plus" disabled={!!progress} aria-label={m.courses_change({ name: user.name })} title={m.courses_change({ name: user.name })} onclick={() => (dialog = { kind: 'courses', people: [user] })}><Plus /></button>{/if}</td>
							<td class="muted">{dateOf(user.created)}</td>
							<td class="muted">{user.seen ? dayOf(user.seen) : m.user_never()}</td>
							<td class="more"><button type="button" class="button plain small" aria-label={m.project_more({ name: user.name })} aria-haspopup="menu" onclick={(e) => openMenu(user, e.currentTarget)}><More /></button></td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div></div>
	</main>
</div>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NewUsersDialog
		roles={me.admin ? ['student', 'teacher', 'admin'] : ['student', 'teacher']}
		{courses}
		{course}
		create={async (list, courses) => {
			const people = await api<Credentials[]>('POST', `users${courses.length ? `?${new URLSearchParams(courses.map((id) => ['course', id]))}` : ''}`, list);
			await refresh();
			dialog = { kind: 'passwords', people };
		}}
		onclose={close}
	/>
{:else if dialog?.kind === 'edit'}
	<UserDialog user={dialog.user} onsaved={refresh} onclose={close} />
{:else if dialog?.kind === 'separate'}
	{const { user, from: kind } = $derived(dialog)}
	{const from = $derived(externalNames[kind]())}
	<ConfirmDialog
		title={m.external_separate({ from })}
		text={user.hasPassword ? m.external_separate_text({ name: user.name, from }) : m.external_separate_only({ name: user.name, from })}
		action={m.external_separate_action()}
		onconfirm={() => void api('DELETE', `users/${user.id}/identities?kind=${kind}`).then(refresh, (error) => (problem = explain(error)))}
		onclose={close}
	/>
{:else if dialog?.kind === 'note'}
	{const { people } = $derived(dialog)}
	<NoteDialog {people} ondone={(noteOf) => void forEach(people, (person) => api('PUT', `users/${person.id}/note`, { text: noteOf(person), before: person.note }))} onclose={close} />
{:else if dialog?.kind === 'courses'}
	{const { people } = $derived(dialog)}
	<CoursesDialog {people} {courses} ondone={(add, remove) => void forEach(people, (person) => changeCourses(person, add, remove))} onclose={close} />
{:else if dialog?.kind === 'password'}
	{const { people } = $derived(dialog)}
	<PasswordDialog {people} ondone={(password) => void setPasswords(people, password)} onclose={close} />
{:else if dialog?.kind === 'delete'}
	{const { people } = $derived(dialog)}
	{const single = $derived(people.length === 1)}
	{const taught = $derived(everyCourse.filter((c) => teachersOf(c).some((u) => people.includes(u))))}
	{const alone = $derived(taught.filter((c) => teachersOf(c).every((u) => people.includes(u))))}
	{const heirs = $derived([{ value: 'delete', text: m.user_course_delete() }, ...users.filter((u) => u.role === 'teacher' && !u.disabled && !people.includes(u)).map((u) => ({ value: u.id, text: u.name, hint: u.login }))])}
	<ConfirmDialog
		disabled={alone.some((c) => !next[c.id])}
		title={single ? m.user_delete() : m.user_delete_many({ count: people.length })}
		text={single ? m.user_delete_text({ name: people[0].name }) : m.user_delete_many_text()}
		onconfirm={() => {
			const chosen = $state.snapshot(next);
			void forEach(people, (person) => api('DELETE', `users/${person.id}`, { courses: chosen }));
		}}
		onclose={close}
	>
		{#if !single}<Names {people} />{/if}
		{#if taught.length > alone.length}<p>{m.user_delete_shared()}</p>{/if}
		{#if alone.length}
			<p>{m.user_delete_alone()}</p>
			{#each alone as course (course.id)}
				<Combobox label={m.user_course_to({ name: course.year ? `${course.name} (${course.year})` : course.name })} options={heirs} bind:value={() => next[course.id] ?? '', (to) => (next[course.id] = to)} />
			{/each}
		{/if}
	</ConfirmDialog>
{:else if dialog?.kind === 'passwords'}
	<Passwords people={dialog.people} onclose={close} />
{/if}

<style>
	/* Only the list scrolls. It gets what is left of the window, but at least half. */
	.screen {
		display: flex;
		min-height: 100dvh;
		flex-direction: column;
	}
	.screen main {
		width: 100%;
		flex: 1 0 auto;
		padding-bottom: 24px;
	}
	.list {
		position: relative;
		flex: 1 0 50dvh;
	}
	/* No higher than its rows. */
	.list .table {
		position: absolute;
		inset: 0 0 auto;
		overflow: auto;
		max-height: 100%;
	}
	thead th {
		position: sticky;
		z-index: 1;
		top: 0;
		background: var(--surface);
	}
	thead button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: pointer;
		font-weight: 600;
		white-space: nowrap;
	}
	thead button:hover,
	[aria-sort] button {
		color: var(--ink);
	}
	.filter {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.bar {
		align-items: center;
		padding: 10px 16px;
		border-radius: 16px;
		background: var(--surface);
	}
	.select {
		width: 44px;
		padding: 0;
	}
	/* The whole cell can be clicked. */
	.select label {
		display: flex;
		min-height: 40px;
		align-items: center;
		justify-content: center;
		padding-left: 8px;
		cursor: pointer;
	}
	.select input {
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: var(--accent);
	}
	.disabled {
		color: var(--muted);
	}
	.note {
		display: -webkit-box;
		overflow: hidden;
		max-width: 320px;
		padding: 2px 0;
		border: 0;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
		font-size: 14px;
		font-weight: 400;
		text-align: left;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.note:hover {
		text-decoration: underline;
	}
	.plus {
		display: inline-flex;
		width: 32px;
		height: 32px;
		margin: -4px 0 -4px 4px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
		vertical-align: middle;
	}
	.plus:hover {
		background: var(--hover);
		color: var(--ink);
	}
	.more {
		width: 60px;
		padding-block: 2px;
	}
</style>
