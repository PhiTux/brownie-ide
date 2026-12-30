<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '../paraglide/messages';
	import { momentOf } from './dates';

	interface Props {
		title: string;
		/** What went wrong at the last login, and when. */
		last?: { problem: string; problemTime: number };
		problem: string;
		/** What to say when it is saved. */
		saved: string;
		busy: boolean;
		save: () => void;
		children: Snippet;
	}
	/** One part of the settings for logging in, such as a way to do it with an account from elsewhere. */
	let { title, last, problem, saved, busy, save, children }: Props = $props();
</script>

<form
	class="card"
	aria-label={title}
	onsubmit={(e) => {
		e.preventDefault();
		save();
	}}
>
	<h2>{title}</h2>
	{@render children()}
	{#if last?.problem}<p class="last">{m.iserv_last_problem({ time: momentOf(last.problemTime) })}<br /><code>{last.problem}</code></p>{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	<div class="end">
		<button class="button primary" disabled={busy}>{m.action_save()}</button>
		{#if saved}<span role="status">{saved}</span>{/if}
	</div>
</form>

<style>
	form,
	form :global(section) {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	form {
		gap: 28px;
		padding: 26px 30px 30px;
	}
	form :global(h3) {
		font-size: 17px;
	}
	form :global(ul) {
		display: flex;
		margin: 0;
		padding-left: 22px;
		flex-direction: column;
		gap: 8px;
	}
	form :global(code) {
		font-family: var(--mono);
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	.end {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
	}
	.last {
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--error-bg);
	}
	@media (max-width: 600px) {
		form {
			padding: 20px 18px;
		}
	}
</style>
