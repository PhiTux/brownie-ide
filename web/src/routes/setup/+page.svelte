<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';

	let data = $state({ code: '', school: '', name: '', login: '', password: '', role: 'teacher' });

	async function submit() {
		await api('POST', 'setup', data);
		await account.refresh();
		location.replace('#/');
	}
</script>

{#if account.setup}
	<FormPage title={m.setup_title()} text={m.setup_text()} action={m.setup_action()} {submit}>
		<label class="field">{m.setup_code()}<input class="input" required autocomplete="off" bind:value={data.code} /></label>
		<label class="field">{m.setup_school()}<input class="input" required maxlength="100" autocomplete="organization" bind:value={data.school} /></label>
		<label class="field">{m.user_name()}<input class="input" required maxlength="100" autocomplete="name" bind:value={data.name} /></label>
		<label class="field">{m.login_name()}<input class="input" required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={data.login} /></label>
		<label class="field">{m.login_password()}<input class="input" type="password" required minlength="8" autocomplete="new-password" bind:value={data.password} /></label>
		<label class="field">
			{m.setup_role()}
			<select class="input" bind:value={data.role}>
				<option value="teacher">{m.setup_role_teacher()}</option>
				<option value="admin">{m.setup_role_admin()}</option>
			</select>
		</label>
	</FormPage>
{:else}
	<FormPage title={m.setup_title()} text={m.setup_done()} action={m.app_overview()} submit={async () => location.replace('#/')}>{''}</FormPage>
{/if}
