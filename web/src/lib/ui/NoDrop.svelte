<script lang="ts">
	import { goto } from '$app/navigation';
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DropArea from './DropArea.svelte';

	/** Where files can't be dropped: it says where they belong. noCourse: a teacher has none for a task yet. */
	let { noCourse = false }: { noCourse?: boolean } = $props();
	let asked = $state(false);
	const text = $derived(noCourse ? m.tasks_no_course_teacher() : account.isTeacher ? m.tasks_drop_teacher({ tasks: m.nav_tasks() }) : m.tasks_drop({ projects: m.nav_my_projects() }));
	const [place, name] = $derived(noCourse ? ['#/courses', m.nav_courses()] : account.isTeacher ? ['#/tasks', m.nav_tasks()] : ['#/projects', m.nav_my_projects()]);
</script>

<DropArea
	{text}
	refused={m.tasks_drop_title()}
	ondropped={(files) => {
		files.catch(() => {}); // They are not needed.
		asked = true;
	}}
/>
{#if asked}<ConfirmDialog title={m.tasks_drop_title()} {text} action={m.tasks_drop_go({ place: name })} onconfirm={() => void goto(place)} onclose={() => (asked = false)} />{/if}
