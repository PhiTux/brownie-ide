<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api, ApiError } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';

	const forced = account.user!.temporary;
	let old = $state('');
	let password = $state('');
	let repeated = $state('');
	let problem = $state('');

	async function submit() {
		problem = password === repeated ? '' : m.password_differ();
		if (problem) return;
		await api('POST', 'password', { old, new: password });
		if (!forced) location.replace('#/');
		await account.refresh();
		if (!account.user) throw new ApiError('login');
	}
</script>

<FormPage title={m.password_title()} text={forced ? m.password_forced() : undefined} action={m.password_action()} {submit}>
	<input hidden autocomplete="username" value={account.user!.login} />
	{#if !forced}<label class="field">{m.password_old()}<input class="input" type="password" required autocomplete="current-password" bind:value={old} /></label>{/if}
	<label class="field">{m.password_new()}<input class="input" type="password" required minlength="8" autocomplete="new-password" bind:value={password} /></label>
	<label class="field">{m.password_repeat()}<input class="input" type="password" required autocomplete="new-password" bind:value={repeated} /></label>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet more()}
		{#if forced}<button type="button" class="button plain" onclick={() => void account.logOut()}>{m.action_logout()}</button>{:else}<a href="#/">{m.action_cancel()}</a>{/if}
	{/snippet}
</FormPage>
