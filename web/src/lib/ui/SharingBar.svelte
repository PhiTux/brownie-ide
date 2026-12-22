<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import { sharing } from '../account/sharing.svelte';
	import { account } from '../account/user.svelte';
	import { timeOf } from './dates';

	/** Requests to the user, and who may look into what. project: the one that is open. */
	let { project }: { project?: string } = $props();
	let problem = $state('');
	const asked = $derived(sharing.owned.filter((share) => share.state === 'asked'));
	const shared = $derived(sharing.owned.filter((share) => share.state !== 'asked' && (!project || share.project === project)));
	const given = $derived(sharing.given.filter((share) => share.state === 'active' && (!project || share.project === project)));

	async function run(what: Promise<void>) {
		problem = '';
		try {
			await what;
		} catch (error) {
			problem = explain(error);
			void sharing.refresh();
		}
	}
	const ending = (until: number | null) => (until ? m.share_ends_at({ time: timeOf(until) }) : m.share_ends_by_you());
</script>

<div class="sharing" aria-live="polite">
	{#if problem}<p class="error-text">{problem}</p>{/if}
	{#each asked as share (share.project + share.user)}
		<div class="asked">
			<i></i>
			<p>{share.project === project ? m.share_asked({ name: share.person }) : m.share_asked_project({ name: share.person, project: share.name })} {m.share_minutes({ count: share.minutes ?? 0 })}</p>
			<button type="button" class="button primary" onclick={() => run(sharing.allow(share))}>{m.share_allow()}</button>
			<button type="button" class="button" onclick={() => run(sharing.end(share.project, share.user))}>{m.share_deny()}</button>
		</div>
	{/each}
	{#each shared as share (share.project + share.user)}
		<div class={{ present: share.present }}>
			<i></i>
			<p>
				{#if project}{share.present ? m.share_present({ name: share.person }) : m.share_invited({ name: share.person })}
				{:else}{share.present ? m.share_present_project({ name: share.person, project: share.name }) : m.share_invited_project({ name: share.person, project: share.name })}{/if}
				{share.state === 'active' ? ending(share.until) : ''}
			</p>
			{#if share.state === 'active'}<button type="button" class="button" onclick={() => run(sharing.end(share.project, share.user))}>{share.present ? m.share_end() : m.share_take_back()}</button>{/if}
		</div>
	{/each}
	{#if project}
		{#each given as share (share.project)}
			<div class="present">
				<i></i>
				<p>{share.until ? m.share_given_until({ name: share.person, time: timeOf(share.until) }) : m.share_given({ name: share.person })}</p>
				<button type="button" class="button" onclick={() => run(sharing.end(share.project, account.user!.id))}>{m.share_leave()}</button>
			</div>
		{/each}
	{:else if given.length}
		<div class="present">
			<i></i>
			<p>
				{m.share_given_list()}
				{#each given as share (share.project)}<a href="#/s/{share.project}">{share.person}: {share.name}{share.until ? ` (${m.share_until({ time: timeOf(share.until) })})` : ''}</a>{' '}{/each}
			</p>
		</div>
	{/if}
</div>

<style>
	.sharing {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.sharing:empty {
		display: none;
	}
	.sharing > div {
		display: flex;
		min-height: 54px;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		padding: 5px 6px 5px 18px;
		border-radius: 16px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}
	p {
		min-width: 0;
		flex: 1 1 260px;
		overflow-wrap: anywhere;
	}
	a {
		margin-right: 12px;
		white-space: nowrap;
	}
	i {
		width: 12px;
		height: 12px;
		flex: none;
		border: 2px solid var(--strong);
		border-radius: 50%;
	}
	.present i {
		border-color: var(--ok);
		background: var(--ok);
	}
	.asked {
		outline: 2px solid var(--accent);
	}
	.asked i {
		border-color: var(--accent);
		background: var(--accent);
	}
</style>
