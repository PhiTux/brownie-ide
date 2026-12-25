<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { account } from '#lib/account/user.svelte.js';
	import { api, explain } from '#lib/account/api.js';
	import { momentOf } from '#lib/ui/dates.js';
	import Header from '#lib/ui/Header.svelte';
	import PasswordField from '#lib/ui/PasswordField.svelte';
	import { noFill } from '#lib/ui/noFill.js';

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

	async function save(e: SubmitEvent) {
		e.preventDefault();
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

<svelte:head><title>{m.signin_title()} – Brownie</title></svelte:head>
<Header />
<main class="page-main">
	<div>
		<p><a href="#/users">{m.nav_users()}</a></p>
		<h1>{m.signin_title()}</h1>
	</div>
	<p>{m.signin_text()}</p>
	{#if settings}
		<form class="card" onsubmit={save}>
			<h2>IServ</h2>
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
			{#if settings.problem}<p class="last">{m.iserv_last_problem({ time: momentOf(settings.problemTime) })}<br /><code>{settings.problem}</code></p>{/if}
			{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
			<div class="end">
				<button class="button primary" disabled={busy}>{m.action_save()}</button>
				{#if saved}<span role="status">{settings.active ? m.iserv_saved_active() : m.iserv_saved()}</span>{/if}
			</div>
		</form>
	{:else if problem}<p class="error-text" role="alert">{problem}</p>{/if}
</main>

<style>
	main {
		max-width: 800px;
	}
	form,
	section {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	form {
		gap: 28px;
		padding: 26px 30px 30px;
	}
	h3 {
		font-size: 17px;
	}
	ul {
		display: flex;
		margin: 0;
		padding-left: 22px;
		flex-direction: column;
		gap: 8px;
	}
	.copy,
	.end {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
	}
	.copy {
		margin-top: 6px;
	}
	code {
		font-family: var(--mono);
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	.last {
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--error-bg);
	}
	@media (max-width: 600px) {
		form {
			padding: 20px 18px;
		}
	}
</style>
