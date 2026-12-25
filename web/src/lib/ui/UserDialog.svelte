<script lang="ts">
	import { m } from '../paraglide/messages';
	import { account, externalNames, type User } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	let { user, onsaved, onclose }: { user: User; onsaved: () => void; onclose: () => void } = $props();
	// svelte-ignore state_referenced_locally
	let data = $state({ name: user.name, login: user.login, role: user.role, admin: user.admin });
	let problem = $state('');

	async function submit() {
		try {
			await api('PATCH', `users/${user.id}`, { ...data, admin: data.role === 'admin' || (data.role === 'teacher' && data.admin) });
			onsaved();
			onclose();
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

<Dialog title={m.user_edit()} {onclose} onsubmit={submit}>
	<label class="field">{m.user_name()}<input class="input" required maxlength="100" {...noFill} bind:value={data.name} /></label>
	{#if user.external.length}<p class="muted">{m.external_name_hint({ from: user.external.map((kind) => externalNames[kind]()).join(' / ') })}</p>{/if}
	<label class="field">{m.login_name()}<!-- Password managers take a text field with this name for a login. --><input class="input" type="search" required {...noFill} autocapitalize="none" spellcheck="false" bind:value={data.login} /></label>
	{#if account.user!.admin || user.role === 'student'}
		<label class="field">
			{m.user_role()}
			<select class="input" bind:value={data.role}>
				<option value="student">{m.role_student()}</option>
				<option value="teacher">{m.role_teacher()}</option>
				{#if account.user!.admin}<option value="admin">{m.role_admin()}</option>{/if}
			</select>
		</label>
		{#if !account.user!.admin}
			{#if data.role === 'teacher'}<p class="muted">{m.user_becomes_teacher()}</p>{/if}
		{:else if data.role === 'teacher'}<label class="check"><input type="checkbox" bind:checked={data.admin} />{m.user_also_admin()}</label>{/if}
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary">{m.action_save()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
