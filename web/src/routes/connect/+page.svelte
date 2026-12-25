<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';

	// Somebody has come from IServ for the first time, and there is an account of that name.
	let name = $state('');
	let login = $state('');
	let password = $state('');
	let problem = $state('');
	api<{ name: string; login: string }>('GET', 'signin/pending').then(
		(person) => ({ name, login } = person),
		(error) => (problem = explain(error))
	);

	async function enter(as: { login: string; password: string } | object) {
		await api('POST', 'signin/pending', as);
		await account.refresh();
		location.replace('#/login'); // which goes on to where the login was asked for
	}
	async function startNew() {
		try {
			await enter({});
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

{#if name}
	<FormPage title={m.connect_title()} text={m.connect_text({ name })} action={m.connect_action()} submit={() => enter({ login, password })}>
		<label class="field">{m.login_name()}<input class="input" required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={login} /></label>
		<PasswordField label={m.login_password()} required autocomplete="current-password" bind:value={password} />
		{#snippet more()}
			{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
			<p>{m.connect_new_text()}</p>
			<button type="button" class="button" onclick={startNew}>{m.connect_new()}</button>
		{/snippet}
	</FormPage>
{:else if problem}
	<FormPage title={m.connect_title()} action={m.action_login()} submit={async () => location.replace('#/login')}><p class="error-text" role="alert">{problem}</p></FormPage>
{/if}
