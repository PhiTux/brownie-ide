<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import Dialog from './Dialog.svelte';
	import type { Credentials } from './Passwords.svelte';

	let { user, onset, onclose }: { user: User; onset: (person: Credentials) => void; onclose: () => void } = $props();
	let own = $state(false);
	let typed = $state('');
	let problem = $state('');
	let busy = $state(false);

	async function submit() {
		if (busy) return;
		busy = true;
		problem = '';
		try {
			const { password } = await api<{ password: string }>('POST', `users/${user.id}/password`, own ? { password: typed } : {});
			onset({ name: user.name, login: user.login, password });
		} catch (error) {
			problem = explain(error);
			busy = false;
		}
	}
</script>

<Dialog title={m.password_for({ name: user.name })} {onclose} onsubmit={submit}>
	<fieldset>
		<legend class="sr-only">{m.login_password()}</legend>
		<label class="check"><input type="radio" value={false} bind:group={own} />{m.password_random()}</label>
		<label class="check"><input type="radio" value={true} bind:group={own} />{m.password_own()}</label>
	</fieldset>
	{#if own}
		<!-- Readable, since it is to be passed on. -->
		<!-- svelte-ignore a11y_autofocus (follows the choice to type one) -->
		<label class="field">{m.password_new()}<input class="input" autofocus required minlength="8" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" bind:value={typed} /></label>
	{/if}
	<p class="muted">{m.password_for_text()}</p>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy}>{m.password_set()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
</style>
