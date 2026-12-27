<script lang="ts">
	import { goto } from '$app/navigation';
	import { account } from '../account/user.svelte';
	import { m } from '../paraglide/messages';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import DropArea from './DropArea.svelte';

	/** Where there are only tasks: files can't be dropped here, and it says where. */
	let asked = $state(false);
	const text = $derived(account.isTeacher ? m.tasks_drop_teacher({ projects: m.nav_my_projects(), add: m.task_add() }) : m.tasks_drop({ projects: m.nav_my_projects() }));
</script>

<DropArea
	{text}
	refused={m.tasks_drop_title()}
	ondropped={(files) => {
		files.catch(() => {}); // They are not needed.
		asked = true;
	}}
/>
{#if asked}<ConfirmDialog title={m.tasks_drop_title()} {text} action={m.tasks_drop_go({ projects: m.nav_my_projects() })} onconfirm={() => void goto('#/projects')} onclose={() => (asked = false)} />{/if}
