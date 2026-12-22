<script lang="ts">
	import { asset } from '$app/paths';
	import type { Snippet } from 'svelte';
	import { explain } from '../account/api';

	interface Props {
		title: string;
		text?: string;
		action: string;
		submit: () => Promise<void>;
		children: Snippet;
		more?: Snippet;
	}
	let { title, text, action, submit, children, more }: Props = $props();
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

<svelte:head><title>{title} – BROWNIE</title></svelte:head>

<main>
	<a href="#/"><img src={asset('logo.webp')} alt="BROWNIE" width="72" height="72" /></a>
	<form class="card" {onsubmit}>
		<h1>{title}</h1>
		{#if text}<p>{text}</p>{/if}
		{@render children()}
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		<button class="button primary" disabled={busy}>{action}</button>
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
	p:not(.error-text) {
		color: var(--muted);
	}
</style>
