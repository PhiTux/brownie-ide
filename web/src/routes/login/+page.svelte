<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { ApiError, explain } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';

	let login = $state('');
	let password = $state('');
	let stay = $state(false);
	/** What went wrong on the way to IServ and back, which ends here. */
	const code = new URLSearchParams(location.hash.split('?')[1]).get('problem');
	const problem = code && explain(new ApiError(code));

	function goOn() {
		const next = sessionStorage.getItem('after-login') ?? '#/';
		sessionStorage.removeItem('after-login');
		location.replace(next);
	}
	if (account.user && !problem) goOn();

	async function submit() {
		await account.logIn(login, password, stay);
		goOn();
	}
</script>

{#if account.user && problem}
	<FormPage title={m.iserv_connect()} action={m.app_overview()} submit={async () => location.replace('#/')}><p class="error-text" role="alert">{problem}</p></FormPage>
{:else}
	<FormPage title={m.login_title()} text={account.school} action={m.action_login()} {submit}>
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
		<label class="field">
			{m.login_name()}
			<!-- svelte-ignore a11y_autofocus (the page is for nothing else) -->
			<input class="input" autofocus required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={login} />
		</label>
		<PasswordField label={m.login_password()} required autocomplete="current-password" bind:value={password} />
		<label class="check"><input type="checkbox" bind:checked={stay} />{m.login_stay()}</label>
		{#snippet more()}
			{#if account.external.includes('iserv')}<button type="button" class="button" onclick={() => location.assign(`api/signin/iserv${stay ? '?stay=1' : ''}`)}>{m.login_iserv()}</button>{/if}
			<a href="#/register">{m.register_link()}</a><a href="#/">{m.login_without()}</a>
		{/snippet}
	</FormPage>
{/if}
