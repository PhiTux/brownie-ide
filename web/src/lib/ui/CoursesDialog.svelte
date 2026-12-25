<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import { titleOf, type Course } from '../account/teaching';
	import Dialog from './Dialog.svelte';
	import Names from './Names.svelte';
	import PickSeveral from './PickSeveral.svelte';

	interface Props {
		people: (User & { courses: string[] })[];
		/** Those that one may change. */
		courses: Course[];
		ondone: (add: string[], remove: string[]) => void;
		onclose: () => void;
	}
	/** Puts people into courses and takes them out. For one, it lists the courses; for several, there is one list for each direction. */
	let { people, courses, ondone, onclose }: Props = $props();
	const single = $derived(people.length === 1);
	const options = (list: Course[]) => list.map((c) => ({ value: c.id, text: titleOf(c) }));
	// svelte-ignore state_referenced_locally
	const before = courses.filter((c) => people.some((person) => person.courses.includes(c.id)));
	// svelte-ignore state_referenced_locally
	let chosen = $state.raw(people.length === 1 ? before.map((c) => c.id) : []);
	let out = $state.raw<string[]>([]);
	const add = $derived(single ? chosen.filter((id) => !before.some((c) => c.id === id)) : chosen);
	const remove = $derived(single ? before.map((c) => c.id).filter((id) => !chosen.includes(id)) : out);
	/** Teachers have no tasks to lose. */
	const warned = $derived(people.some((person) => person.role === 'student' && person.courses.some((id) => remove.includes(id))));
</script>

<Dialog
	title={single ? m.courses_of({ name: people[0].name }) : m.courses_of_many({ count: people.length })}
	{onclose}
	width="480px"
	onsubmit={() => {
		ondone(add, remove);
		onclose();
	}}
>
	{#if !single}<Names {people} />{/if}
	<PickSeveral label={m.courses_add()} autofocus options={options(courses.filter((c) => !out.includes(c.id)))} bind:chosen dropText={(name) => (single ? m.courses_take_out({ name }) : m.user_courses_drop({ name }))} />
	{#if !single && before.length}
		<PickSeveral label={m.courses_remove()} options={options(before.filter((c) => !chosen.includes(c.id)))} bind:chosen={out} dropText={(name) => m.courses_keep({ name })} />
	{/if}
	{#if warned}
		<div class="warning" role="status">
			<p>{m.courses_remove_tasks({ projects: m.nav_my_projects() })}</p>
			<p>{m.courses_remove_access()}</p>
		</div>
	{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!add.length && !remove.length}>{m.action_save()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	.warning {
		display: flex;
		padding: 12px 16px;
		flex-direction: column;
		gap: 8px;
		border-radius: 12px;
		background: var(--error-bg);
	}
</style>
