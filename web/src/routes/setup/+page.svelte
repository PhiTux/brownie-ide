<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api } from '#lib/account/api.js';
	import FormPage from '#lib/ui/FormPage.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';
	import { noFill } from '#lib/ui/noFill.js';

	let data = $state({ code: '', school: '', name: '', login: '', password: '', role: 'teacher' });

	async function submit() {
		await api('POST', 'setup', data);
		await account.refresh();
		location.replace('#/');
	}
</script>

{#if account.setup}
	<FormPage title={m.setup_title()} text={m.setup_text()} action={m.setup_action()} {submit}>
		<label class="field">{m.setup_code()}<input class="input" required {...noFill} bind:value={data.code} /></label>
		<label class="field">{m.setup_school()}<input class="input" required maxlength="100" autocomplete="organization" bind:value={data.school} /></label>
		<label class="field">{m.user_name()}<input class="input" required maxlength="100" autocomplete="name" bind:value={data.name} /></label>
		<label class="field">{m.login_name()}<input class="input" required autocomplete="username" autocapitalize="none" spellcheck="false" bind:value={data.login} /></label>
		<PasswordField label={m.login_password()} required minlength={8} autocomplete="new-password" bind:value={data.password} />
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
