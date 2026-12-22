<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { sharing } from '../account/sharing.svelte';
	import Dialog from './Dialog.svelte';

	let { project, onclose }: { project: string; onclose: () => void } = $props();
	let people = $state.raw<{ id: string; name: string }[] | null>(null);
	let user = $state('');
	let minutes = $state('45');
	let problem = $state('');
	// svelte-ignore state_referenced_locally
	api<{ id: string; name: string }[]>('GET', `projects/${project}/teachers`).then(
		(list) => {
			people = list.filter((p) => !sharing.owned.some((share) => share.project === project && share.user === p.id && share.state === 'active'));
			user = people[0]?.id ?? '';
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

<Dialog title={m.share_invite()} {onclose} onsubmit={submit}>
	{#if people?.length}
		<label class="field">{m.share_whom()}<select class="input" bind:value={user}>{#each people as person (person.id)}<option value={person.id}>{person.name}</option>{/each}</select></label>
		<label class="field">
			{m.share_how_long()}
			<select class="input" bind:value={minutes}>
				{#each ['45', '90'] as count (count)}<option value={count}>{m.share_option({ count })}</option>{/each}
				<option value="">{m.share_option_open()}</option>
			</select>
		</label>
		<p class="muted">{m.share_invite_text()}</p>
	{:else if people}<p>{m.share_nobody()}</p>{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={!user}>{m.share_invite_action()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
