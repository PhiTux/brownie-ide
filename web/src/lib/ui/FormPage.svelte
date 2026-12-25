<script lang="ts">
	import { asset } from '$app/paths';
	import type { Snippet } from 'svelte';
	import { explain } from '../account/api';
	import { m } from '../paraglide/messages';

	interface Props {
		title: string;
		text?: string;
		action: string;
		submit: () => Promise<void>;
		children: Snippet;
		more?: Snippet;
		/** Another way, which comes first and is the more important one. */
		first?: Snippet;
	}
	let { title, text, action, submit, children, more, first }: Props = $props();
	let problem = $state('');
	let busy = $state(false);

	async function onsubmit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		problem = '';
		try {
			await submit();
		} catch (error) {
			problem = explain(error);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{title} – Brownie</title></svelte:head>

<main>
	<a href="#/"><img src={asset('logo.webp')} alt="Brownie" width="72" height="72" /></a>
	<form class="card" {onsubmit}>
		<h1>{title}</h1>
		{#if text}<p>{text}</p>{/if}
		{#if first}
			{@render first()}
			<div class="or">{m.login_or()}</div>
		{/if}
		{@render children()}
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		<button class={['button', { primary: !first }]} disabled={busy}>{action}</button>
		{@render more?.()}
	</form>
</main>

<style>
	main {
		display: flex;
		min-height: 100dvh;
		padding: 24px 18px;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 20px;
	}
	form {
		display: flex;
		width: min(440px, 100%);
		padding: 28px 30px 30px;
		flex-direction: column;
		gap: 18px;
	}
	h1 {
		font-size: 26px;
		letter-spacing: -0.01em;
	}
	.or {
		display: flex;
		align-items: center;
		gap: 14px;
		color: var(--muted);
	}
	.or::before,
	.or::after {
		content: '';
		flex: 1;
		border-top: 1px solid var(--strong);
	}
	p:not(.error-text) {
		color: var(--muted);
	}
</style>
