<script lang="ts">
	import { m } from '../paraglide/messages';
	import { account } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import PasswordField from './PasswordField.svelte';
	import { noFill } from './noFill';
	import SignInCard from './SignInCard.svelte';

	interface Settings {
		active: boolean;
		address: string;
		clientId: string;
		hasSecret: boolean;
		teachers: string[];
		students: string[];
		/** The address IServ sends the browser back to, as the server sees it. */
		callback: string;
		problem: string;
		problemTime: number;
	}
	let settings = $state.raw<Settings | null>(null);
	let data = $state({ active: false, address: '', clientId: '', secret: '', teachers: '', students: '' });
	let problem = $state('');
	let saved = $state(false);
	let busy = $state(false);
	let copied = $state(false);
	const wrongScheme = $derived(!!settings && new URL(settings.callback).origin !== location.origin);

	async function load() {
		try {
			settings = await api<Settings>('GET', 'settings/iserv');
			const { active, address, clientId, teachers, students } = settings;
			data = { active, address, clientId, secret: '', teachers: teachers.join(', '), students: students.join(', ') };
		} catch (error) {
			problem = explain(error);
		}
	}
	void load();

	async function save() {
		problem = '';
		saved = false;
		busy = true;
		try {
			await api('PUT', 'settings/iserv', { ...data, teachers: data.teachers.split(','), students: data.students.split(',') });
			await load();
			await account.refresh();
			saved = true;
		} catch (error) {
			problem = explain(error);
		} finally {
			busy = false;
		}
	}
	async function copy() {
		await navigator.clipboard.writeText(settings!.callback);
		copied = true;
	}
</script>

{#if settings}
	<SignInCard title="IServ" last={settings} {problem} {busy} {save} saved={saved ? (settings.active ? m.iserv_saved_active() : m.iserv_saved()) : ''}>
		<section>
			<h3>{m.iserv_step_there()}</h3>
			<p>{m.iserv_there()}</p>
			<ul>
				<li>{m.iserv_there_trusted()}</li>
				<li>{m.iserv_there_grant()}</li>
				<li>{m.iserv_there_scopes()}</li>
				<li>
					{m.iserv_there_callback()}
					<div class="copy"><code>{settings.callback}</code><button type="button" class="button small" onclick={copy}>{copied ? m.iserv_copied() : m.iserv_copy()}</button></div>
				</li>
			</ul>
			{#if wrongScheme}<p class="error-text">{m.iserv_proxy()}</p>{/if}
			<p class="muted">{m.iserv_there_right()}</p>
		</section>
		<section>
			<h3>{m.iserv_step_here()}</h3>
			<label class="field">{m.iserv_address()}<input class="input" required placeholder="mein-iserv.de" inputmode="url" autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.address} /></label>
			<label class="field">{m.iserv_client()}<input class="input" required autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.clientId} /></label>
			<PasswordField label={settings.hasSecret ? m.iserv_secret_keep() : m.iserv_secret()} required={!settings.hasSecret} {...noFill} autocomplete="new-password" bind:value={data.secret} />
			<label class="field">{m.iserv_teachers()}<input class="input" {...noFill} bind:value={data.teachers} /></label>
			<label class="field">{m.iserv_students()}<input class="input" {...noFill} bind:value={data.students} /></label>
			<p class="muted">{m.iserv_roles_hint()}</p>
			<label class="check"><input type="checkbox" bind:checked={data.active} />{m.iserv_active()}</label>
		</section>
	</SignInCard>
{:else if problem}<p class="error-text" role="alert">{problem}</p>{/if}

<style>
	.copy {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
		margin-top: 6px;
	}
</style>
