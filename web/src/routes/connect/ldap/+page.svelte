<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';

	// Who is logged in connects the account with that of the school's directory.
	let login = $state('');
	let password = $state('');

	async function submit() {
		await api('POST', 'signin/ldap/connect', { login, password });
		await account.refresh();
		location.replace('#/');
	}
</script>

<FormPage title={m.ldap_connect()} text={m.ldap_connect_text()} action={m.connect_action()} {submit}>
	<label class="field">{m.login_name()}<input class="input" required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={login} /></label>
	<PasswordField label={m.login_password()} required autocomplete="current-password" bind:value={password} />
	{#snippet more()}<a href="#/">{m.action_cancel()}</a>{/snippet}
</FormPage>
