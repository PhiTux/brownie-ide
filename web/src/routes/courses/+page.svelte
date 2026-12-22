<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import { schoolYear, type Course } from '#lib/account/teaching.js';
	import CourseDialog from '#lib/ui/CourseDialog.svelte';
	import Header from '#lib/ui/Header.svelte';

	let courses = $state.raw<Course[] | null>(null);
	let problem = $state('');
	let creating = $state(false);
	const refresh = () =>
		api<Course[]>('GET', 'courses').then(
			(list) => (courses = list),
			(error) => (problem = explain(error))
		);
	void refresh();

	async function create(name: string, year: string) {
		const { id } = await api<{ id: string }>('POST', 'courses', { name, year });
		await goto(`#/courses/${id}`);
	}
	async function substitute(course: Course) {
		problem = '';
		try {
			await api('PUT', `courses/${course.id}/teachers/${account.user!.id}`, { substitute: true });
			await goto(`#/courses/${course.id}`);
		} catch (error) {
			problem = explain(error);
		}
	}
	const groups = $derived([
		{ title: null, list: (courses ?? []).filter((c) => c.mine && !c.archived) },
		{ title: m.courses_others(), list: (courses ?? []).filter((c) => !c.mine && !c.archived) },
		{ title: m.courses_archived(), list: (courses ?? []).filter((c) => c.archived) }
	]);
</script>

<svelte:head><title>{m.nav_courses()} – BROWNIE</title></svelte:head>
<Header />
<main class="page-main">
	<div class="page-head">
		<h1>{m.nav_courses()}</h1>
		<button type="button" class="button primary" onclick={() => (creating = true)}>{m.course_new()}</button>
	</div>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if courses && !courses.length}<p>{m.courses_none()}</p>{/if}
	{#each groups as { title, list } (title)}
		{#if list.length}
			<section>
				{#if title}<h2>{title}</h2>{/if}
				<div class="table">
					<table>
						<thead><tr><th scope="col">{m.course_name()}</th><th scope="col">{m.course_year()}</th><th scope="col">{m.course_teachers()}</th><th scope="col">{m.course_members()}</th><th scope="col"><span class="sr-only">{m.user_actions()}</span></th></tr></thead>
						<tbody>
							{#each list as course (course.id)}
								<tr>
									<th scope="row"><a href="#/courses/{course.id}">{course.name}</a></th>
									<td>{course.year}</td>
									<td>{course.teachers.join(', ')}</td>
									<td>{course.members}</td>
									<td>{#if account.isTeacher && !course.mine && !course.archived}<button type="button" class="link-button" onclick={() => substitute(course)}>{m.course_substitute()}</button>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</section>
		{/if}
	{/each}
</main>
{#if creating}<CourseDialog title={m.course_new()} name="" year={schoolYear()} action={m.project_create()} ondone={create} onclose={() => (creating = false)} />{/if}

<style>
	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
</style>
