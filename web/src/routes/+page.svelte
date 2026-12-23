<script lang="ts">
	import { account } from '#lib/account/user.svelte.js';
	import AccountHome from '#lib/ui/AccountHome.svelte';
	import CourseTasks from '#lib/ui/CourseTasks.svelte';
	import GuestHome from '#lib/ui/GuestHome.svelte';
	import Users from './users/+page.svelte';
</script>

{#if !account.user}
	<GuestHome />
{:else if account.user.role === 'admin'}
	<Users />
{:else if account.user.role === 'student'}
	<CourseTasks />
{:else}
	<AccountHome />
{/if}
