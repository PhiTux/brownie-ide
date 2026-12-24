<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import FormPage from '#lib/ui/FormPage.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';

	let login = $state('');
	let password = $state('');
	let stay = $state(false);

	async function submit() {
		await account.logIn(login, password, stay);
		const next = sessionStorage.getItem('after-login') ?? '#/';
		sessionStorage.removeItem('after-login');
		location.replace(next);
	}
</script>

<FormPage title={m.login_title()} text={account.school} action={m.action_login()} {submit}>
	<label class="field">
		{m.login_name()}
		<!-- svelte-ignore a11y_autofocus (the page is for nothing else) -->
		<input class="input" autofocus required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={login} />
	</label>
	<PasswordField label={m.login_password()} required autocomplete="current-password" bind:value={password} />
	<label class="check"><input type="checkbox" bind:checked={stay} />{m.login_stay()}</label>
	{#snippet more()}<a href="#/register">{m.register_link()}</a><a href="#/">{m.login_without()}</a>{/snippet}
</FormPage>
