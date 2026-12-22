<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';

	let data = $state({ code: '', name: '', login: '', password: '' });

	async function submit() {
		await api('POST', 'register', data);
		await account.refresh();
		location.replace('#/');
	}
</script>

<FormPage title={m.register_title()} text={m.register_text()} action={m.register_action()} {submit}>
	<label class="field">{m.course_code()}<input class="input" required autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={data.code} /></label>
	<label class="field">{m.register_name()}<input class="input" required maxlength="100" autocomplete="name" bind:value={data.name} /></label>
	<label class="field">{m.login_name()}<input class="input" required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={data.login} /></label>
	<label class="field">{m.password_new()}<input class="input" type="password" required minlength="8" autocomplete="new-password" bind:value={data.password} /></label>
	{#snippet more()}<a href="#/login">{m.register_have()}</a>{/snippet}
</FormPage>
