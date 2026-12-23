<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { sharing } from '../account/sharing.svelte';
	import Dialog from './Dialog.svelte';

	/** team: students can be invited, too. */
	let { project, team, onclose }: { project: string; team: boolean; onclose: () => void } = $props();
	interface Person {
		id: string;
		name: string;
		teacher: boolean;
	}
	let people = $state.raw<Person[] | null>(null);
	const groups = $derived([
		{ title: m.share_mates(), list: people?.filter((person) => !person.teacher) ?? [] },
		{ title: m.course_teachers(), list: people?.filter((person) => person.teacher) ?? [] }
	]);
	let user = $state('');
	// Working together takes longer than a hint of the teacher.
	// svelte-ignore state_referenced_locally
	let minutes = $state(team ? '' : '45');
	let problem = $state('');
	// svelte-ignore state_referenced_locally
	api<Person[]>('GET', `projects/${project}/people`).then(
		(list) => {
			people = list.filter((p) => !sharing.owned.some((share) => share.project === project && share.user === p.id && share.state === 'active'));
			user = (people.find((person) => !person.teacher) ?? people[0])?.id ?? '';
		},
		(error) => (problem = explain(error))
	);

	async function submit() {
		if (!user) return;
		try {
			await sharing.invite(project, user, minutes ? Number(minutes) : null);
			onclose();
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<Dialog title={team ? m.share_invite_team() : m.share_invite()} {onclose} onsubmit={submit}>
	{#if people?.length}
		<label class="field">{team ? m.share_whom_team() : m.share_whom()}
			<select class="input" bind:value={user}>
				{#each groups.filter((group) => group.list.length) as group (group.title)}
					<optgroup label={group.title}>{#each group.list as person (person.id)}<option value={person.id}>{person.name}</option>{/each}</optgroup>
				{/each}
			</select>
		</label>
		<label class="field">
			{m.share_how_long()}
			<select class="input" bind:value={minutes}>
				{#each ['45', '90'] as count (count)}<option value={count}>{m.share_option({ count })}</option>{/each}
				<option value="">{m.share_option_open()}</option>
			</select>
		</label>
		<p class="muted">{team ? m.share_invite_text_team() : m.share_invite_text()}</p>
	{:else if people}<p>{team ? m.share_nobody_team() : m.share_nobody()}</p>{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!user}>{m.share_invite_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
