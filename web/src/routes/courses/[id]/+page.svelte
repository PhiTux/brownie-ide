<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { account, type User } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import { titleOf, type CourseDetails } from '#lib/account/teaching.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import CourseDialog from '#lib/ui/CourseDialog.svelte';
	import { dayOf, timeOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import NewUsersDialog from '#lib/ui/NewUsersDialog.svelte';
	import Passwords, { type Credentials } from '#lib/ui/Passwords.svelte';
	import PickPeopleDialog from '#lib/ui/PickPeopleDialog.svelte';

	const id = $derived(page.params.id!);
	let course = $state.raw<CourseDetails | null>(null);
	let users = $state.raw<User[]>([]);
	let problem = $state('');
	let dialog = $state.raw<{ kind: 'edit' | 'delete' | 'new' | 'members' | 'teachers' } | { kind: 'remove'; member: CourseDetails['members'][number] } | { kind: 'passwords'; people: Credentials[] } | null>(null);
	const close = () => (dialog = null);

	async function refresh() {
		try {
			course = await api<CourseDetails>('GET', `courses/${id}`);
		} catch (error) {
			problem = explain(error);
		}
	}
	$effect(() => {
		void id;
		void refresh();
	});
	// The code goes when its time is over. The clock here may be ahead of the server's.
	$effect(() => {
		if (!course?.codeUntil) return;
		const timer = setTimeout(refresh, Math.max(5000, course.codeUntil - Date.now() + 500));
		return () => clearTimeout(timer);
	});
	async function run(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
		await refresh();
	}
	async function pick(kind: 'members' | 'teachers') {
		await run(async () => (users = await api<User[]>('GET', 'users')));
		dialog = { kind };
	}
	const patch = (change: object) => api('PATCH', `courses/${id}`, change);
</script>

<svelte:head><title>{course?.name ?? m.nav_courses()} – Brownie</title></svelte:head>
<Header />
<main class="page-main">
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if course}
		<div class="page-head">
			<div>
				<p><a href="#/courses">{m.nav_courses()}</a></p>
				<h1>{titleOf(course)}{course.archived ? ` (${m.course_archived()})` : ''}</h1>
			</div>
			{#if course.mayEdit}
				<div class="actions">
					{#if course.mine}<a class="button primary" href="#/tasks" onclick={() => account.chooseCourse(id)}>{m.nav_tasks()}</a>{/if}
					<button type="button" class="button" onclick={() => (dialog = { kind: 'edit' })}>{m.action_edit()}</button>
					<button type="button" class="button" onclick={() => run(() => patch({ archived: !course!.archived }))}>{course.archived ? m.course_unarchive() : m.course_archive()}</button>
					<button type="button" class="button" onclick={() => (dialog = { kind: 'delete' })}>{m.action_delete()}</button>
				</div>
			{/if}
		</div>

		<section>
			<div class="page-head">
				<h2>{m.course_teachers()}</h2>
				{#if course.mayEdit}<button type="button" class="link-button" onclick={() => pick('teachers')}>{m.course_add_teacher()}</button>{/if}
			</div>
			<ul class="people">
				{#each course.teachers as teacher (teacher.id)}
					<li>
						{teacher.name}{teacher.substitute ? ` (${m.course_is_substitute()})` : ''}
						{#if course.mayEdit && course.teachers.length > 1}<button type="button" class="link-button" aria-label={m.course_remove_person({ name: teacher.name })} onclick={() => run(() => api('DELETE', `courses/${id}/teachers/${teacher.id}`))}>{m.action_remove()}</button>{/if}
					</li>
				{/each}
			</ul>
			{#if account.isTeacher && !course.mine}<button type="button" class="button" onclick={() => run(() => api('PUT', `courses/${id}/teachers/${account.user!.id}`, { substitute: true }))}>{m.course_substitute()}</button>{/if}
		</section>

		{#if course.mayEdit}
			<section>
				<h2>{m.course_code()}</h2>
				{#if course.code && course.codeUntil}
					<p><strong class="code">{course.code}</strong></p>
					<p class="muted">{m.course_code_text({ time: timeOf(course.codeUntil) })}</p>
					<div class="actions">
						<button type="button" class="link-button" onclick={() => run(() => api('POST', `courses/${id}/code`))}>{m.course_code_new()}</button>
						<button type="button" class="link-button" onclick={() => run(() => api('DELETE', `courses/${id}/code`))}>{m.course_code_off()}</button>
					</div>
				{:else}
					<p class="muted">{m.course_code_none()}</p>
					<div class="actions"><button type="button" class="button" onclick={() => run(() => api('POST', `courses/${id}/code`))}>{m.course_code_make()}</button></div>
				{/if}
			</section>
		{/if}

		<section>
			<div class="page-head">
				<h2>{m.course_members_count({ count: course.members.length })}</h2>
				{#if course.mayEdit}
					<div class="actions">
						<button type="button" class="button" onclick={() => pick('members')}>{m.course_add_members()}</button>
						<button type="button" class="button primary" onclick={() => (dialog = { kind: 'new' })}>{m.user_new()}</button>
					</div>
				{/if}
			</div>
			{#if course.members.length}
				<div class="table">
					<table>
						<thead><tr><th scope="col">{m.user_name()}</th><th scope="col">{m.login_name()}</th><th scope="col">{m.user_seen()}</th><th scope="col"><span class="sr-only">{m.user_actions()}</span></th></tr></thead>
						<tbody>
							{#each course.members as member (member.id)}
								<tr>
									<th scope="row">{member.name}</th>
									<td>{member.login}</td>
									<td class="muted">{member.seen ? dayOf(member.seen) : m.user_never()}</td>
									<td>{#if course.mayEdit}<button type="button" class="link-button" aria-label={m.course_remove_person({ name: member.name })} onclick={() => (dialog = { kind: 'remove', member })}>{m.action_remove()}</button>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/if}
</main>

{#if course && dialog}
	{#if dialog.kind === 'edit'}
		<CourseDialog
			title={m.action_edit()}
			name={course.name}
			year={course.year}
			action={m.action_save()}
			ondone={async (name, year) => {
				await patch({ name, year });
				await refresh();
			}}
			onclose={close}
		/>
	{:else if dialog.kind === 'delete'}
		<ConfirmDialog
			title={m.course_delete()}
			text={m.course_delete_text({ name: course.name })}
			onconfirm={async () => {
				try {
					await api('DELETE', `courses/${id}`);
					await goto('#/courses');
				} catch (error) {
					problem = explain(error);
				}
			}}
			onclose={close}
		/>
	{:else if dialog.kind === 'remove'}
		{const { member } = $derived(dialog)}
		<ConfirmDialog
			title={m.course_remove_person({ name: member.name })}
			text={m.course_remove_tasks()}
			action={m.course_remove_action()}
			onconfirm={() => run(() => api('DELETE', `courses/${id}/members/${member.id}`))}
			onclose={close}
		>
			<p>{m.course_remove_projects({ projects: m.nav_my_projects() })}</p>
			<p>{m.course_remove_access()}</p>
			<p>{m.course_remove_back()}</p>
		</ConfirmDialog>
	{:else if dialog.kind === 'new'}
		<NewUsersDialog
			roles={['student']}
			create={async (list) => {
				const people = await api<Credentials[]>('POST', `courses/${id}/members`, { new: list });
				await refresh();
				dialog = { kind: 'passwords', people };
			}}
			onclose={close}
		/>
	{:else if dialog.kind === 'passwords'}
		<Passwords people={dialog.people} onclose={close} />
	{:else if dialog.kind === 'members'}
		<PickPeopleDialog
			title={m.course_add_members()}
			people={users.filter((u) => u.role === 'student' && !course!.members.some((member) => member.id === u.id))}
			ondone={(ids) => run(() => api('POST', `courses/${id}/members`, { users: ids }))}
			onclose={close}
		/>
	{:else if dialog.kind === 'teachers'}
		<PickPeopleDialog
			title={m.course_add_teacher()}
			people={users.filter((u) => u.role === 'teacher' && !course!.teachers.some((teacher) => teacher.id === u.id))}
			ondone={(ids) => run(() => Promise.all(ids.map((user) => api('PUT', `courses/${id}/teachers/${user}`, { substitute: false }))))}
			onclose={close}
		/>
	{/if}
{/if}

<style>
	section {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
	}
	section > .button {
		align-self: flex-start;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 18px;
	}
	.people {
		display: flex;
		margin: 0;
		padding: 0;
		flex-direction: column;
		list-style: none;
	}
	.people li {
		display: flex;
		min-height: 40px;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 16px;
	}
	.code {
		font: 700 26px var(--mono);
		letter-spacing: 0.06em;
	}
</style>
