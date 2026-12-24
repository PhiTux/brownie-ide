<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { m } from '../paraglide/messages';
	import Eye from './icons/Eye.svelte';

	/** A password, hidden while it is typed. A click shows it for a moment. */
	let { label, value = $bindable(''), ...rest }: { label: string; value?: string } & Omit<HTMLInputAttributes, 'value' | 'type'> = $props();
	const id = $props.id();
	const SHOWN_FOR = 10_000;
	let shown = $state(false);

	$effect(() => {
		if (!shown) return;
		const timer = setTimeout(() => (shown = false), SHOWN_FOR);
		return () => clearTimeout(timer);
	});
</script>

<div class="field">
	<label for={id}>{label}</label>
	<div class="password">
		<input {...rest} {id} class="input" type={shown ? 'text' : 'password'} autocapitalize="none" spellcheck="false" {value} oninput={(e) => (value = e.currentTarget.value)} />
		<!-- Tab goes on to the next field. -->
		<button type="button" tabindex="-1" aria-label={shown ? m.password_hide() : m.password_show()} title={shown ? m.password_hide() : m.password_show()} onclick={() => (shown = !shown)}><Eye crossed={shown} /></button>
	</div>
</div>

<style>
	.password {
		position: relative;
		display: flex;
	}
	input {
		width: 100%;
		padding-right: 48px;
	}
	/* Edge has a button of its own. */
	input::-ms-reveal {
		display: none;
	}
	button {
		position: absolute;
		top: 0;
		right: 0;
		display: inline-flex;
		width: 44px;
		height: 100%;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 12px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	button:hover {
		color: var(--ink);
	}
</style>
