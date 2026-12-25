<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, ApiError, explain } from '../account/api';
	import { account } from '../account/user.svelte';
	import { dateOf } from './dates';
	import { noFill } from './noFill';
	import PasswordField from './PasswordField.svelte';
	import SignInCard from './SignInCard.svelte';

	interface Settings {
		active: boolean;
		address: string;
		security: 'tls' | 'starttls' | 'none';
		certificate: string;
		user: string;
		hasSecret: boolean;
		base: string;
		attribute: string;
		teachers: string[];
		students: string[];
		problem: string;
		problemTime: number;
	}
	interface Person {
		dn: string;
		name: string;
		login: string;
		role: 'teacher' | 'student' | '';
		groups: string[];
	}
	interface Certificate {
		certificate: string;
		subject: string;
		issuer: string;
		until: number;
		fingerprint: string;
	}
	let settings = $state.raw<Settings | null>(null);
	let data = $state({ active: false, address: '', security: 'tls', certificate: '', user: '', secret: '', base: '', attribute: '', teachers: '', students: '' });
	let problem = $state('');
	let saved = $state(false);
	let busy = $state(false);
	let untrusted = $state(false);
	let seen = $state.raw<Certificate | null>(null);
	let login = $state('');
	let person = $state.raw<Person | null>(null);
	/** It belongs to looking somebody up, and is shown there. */
	let noPerson = $state('');

	const lines = (text: string) => text.split('\n');
	const all = () => ({ ...data, teachers: lines(data.teachers), students: lines(data.students) });

	async function load() {
		settings = await api<Settings>('GET', 'settings/ldap');
		const { active, address, security, certificate, user, base, attribute, teachers, students } = settings;
		data = { active, address, security, certificate, user, secret: '', base, attribute, teachers: teachers.join('\n'), students: students.join('\n') };
	}
	load().catch((error) => (problem = explain(error)));

	/** Runs one after the other, and says what went wrong. */
	async function run(action: () => Promise<void>, tell: (text: string) => void) {
		if (busy) return;
		busy = true;
		saved = false;
		problem = noPerson = '';
		try {
			await action();
			untrusted = false;
		} catch (error) {
			tell(explain(error));
			untrusted = error instanceof ApiError && error.code === 'ldap-certificate';
			// The server has noted the details. What is typed stays.
			settings = await api<Settings>('GET', 'settings/ldap').catch(() => settings);
		} finally {
			busy = false;
		}
	}
	const save = () =>
		run(
			async () => {
				await api('PUT', 'settings/ldap', all());
				await load();
				await account.refresh();
				saved = true;
			},
			(text) => (problem = text)
		);
	const lookUp = () => {
		person = null;
		if (!login.trim()) return;
		void run(
			async () => {
				person = await api<Person>('POST', 'settings/ldap/person', { ...all(), login });
			},
			(text) => (noPerson = text)
		);
	};
	const getCertificate = () =>
		run(
			async () => {
				seen = await api<Certificate>('POST', 'settings/ldap/certificate', all());
			},
			(text) => (problem = text)
		);
</script>

{#if settings}
	<SignInCard title={m.ldap_name()} last={settings} {problem} {busy} {save} saved={saved ? (settings.active ? m.ldap_saved_active() : m.ldap_saved()) : ''}>
		<p>{m.ldap_text()}</p>
		<section>
			<h3>{m.ldap_step_server()}</h3>
			<label class="field">{m.ldap_address()}<input class="input" required placeholder="dc1.schule.local" autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.address} /></label>
			<label class="field">
				{m.ldap_security()}
				<select class="input" bind:value={data.security}>
					<option value="tls">{m.ldap_tls()}</option>
					<option value="starttls">{m.ldap_starttls()}</option>
					<option value="none">{m.ldap_none()}</option>
				</select>
			</label>
			{#if data.security === 'none'}
				<p class="error-text">{m.ldap_none_warning()}</p>
			{:else}
				<details open={untrusted || !!data.certificate || !!seen}>
					<summary>{m.ldap_certificate()}</summary>
					<textarea class="input code" rows="4" aria-label={m.ldap_certificate()} placeholder="-----BEGIN CERTIFICATE-----" spellcheck="false" {...noFill} bind:value={data.certificate}></textarea>
					<div><button type="button" class="button small" disabled={busy || !data.address.trim()} onclick={getCertificate}>{m.ldap_certificate_get()}</button></div>
					{#if seen}
						<div class="found">
							<p>{m.ldap_certificate_seen()}</p>
							<p>
								{m.ldap_certificate_for({ name: seen.subject || '–' })}<br />
								{m.ldap_certificate_from({ name: seen.issuer || '–' })}<br />
								{m.ldap_certificate_until({ date: dateOf(seen.until) })}<br />
								{m.ldap_certificate_print()} <code>{seen.fingerprint.match(/../g)?.join(':')}</code>
							</p>
							<div>
								<button
									type="button"
									class="button small"
									onclick={() => {
										data.certificate = seen!.certificate;
										seen = null;
										problem = '';
									}}>{m.ldap_certificate_trust()}</button
								>
							</div>
						</div>
					{/if}
				</details>
			{/if}
		</section>
		<section>
			<h3>{m.ldap_step_account()}</h3>
			<p>{m.ldap_account_text()}</p>
			<label class="field">{m.ldap_user()}<input class="input" autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.user} /></label>
			<PasswordField label={settings.hasSecret ? m.ldap_secret_keep() : m.ldap_secret()} {...noFill} autocomplete="new-password" bind:value={data.secret} />
		</section>
		<section>
			<h3>{m.ldap_step_people()}</h3>
			<label class="field">{m.ldap_teachers()}<textarea class="input" rows="2" spellcheck="false" {...noFill} bind:value={data.teachers}></textarea></label>
			<label class="field">{m.ldap_students()}<textarea class="input" rows="2" spellcheck="false" {...noFill} bind:value={data.students}></textarea></label>
			<p class="muted">{m.ldap_groups_hint()}</p>
			<details open={!!settings.base || !!settings.attribute}>
				<summary>{m.ldap_more()}</summary>
				<label class="field">{m.ldap_base()}<input class="input" autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.base} /></label>
				<label class="field">{m.ldap_attribute()}<input class="input" type="search" autocapitalize="none" spellcheck="false" {...noFill} bind:value={data.attribute} /></label>
			</details>
		</section>
		<section>
			<h3>{m.ldap_try()}</h3>
			<p>{m.ldap_try_text()}</p>
			<div class="try">
				<input
					class="input"
					type="search"
					aria-label={m.login_name()}
					autocapitalize="none"
					spellcheck="false"
					{...noFill}
					bind:value={login}
					onkeydown={(e) => {
						if (e.key !== 'Enter') return;
						e.preventDefault(); // which would save
						lookUp();
					}}
				/>
				<button type="button" class="button" disabled={busy || !data.address.trim() || !login.trim()} onclick={lookUp}>{m.ldap_try_action()}</button>
			</div>
			{#if noPerson}<p class="error-text" role="alert">{noPerson}</p>{/if}
			{#if person}
				<div class="found" role="status">
					<p>
						<strong>{person.name}</strong> ({person.login})<br />
						{person.role ? m.ldap_try_becomes({ role: person.role === 'teacher' ? m.role_teacher() : m.role_student() }) : m.ldap_try_nothing()}
					</p>
					{#if person.groups.length}
						<p>{m.ldap_try_groups()}</p>
						<ul>{#each person.groups as group (group)}<li><code>{group}</code></li>{/each}</ul>
					{/if}
				</div>
			{/if}
		</section>
		<label class="check"><input type="checkbox" bind:checked={data.active} />{m.ldap_active()}</label>
	</SignInCard>
{:else if problem}<p class="error-text" role="alert">{problem}</p>{/if}

<style>
	textarea {
		width: 100%;
		font: inherit;
		padding-block: 10px;
		resize: vertical;
	}
	textarea.code {
		font-family: var(--mono);
		font-size: 13px;
	}
	summary {
		cursor: pointer;
	}
	details[open] {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	details[open] > :global(*) {
		margin-top: 12px;
	}
	.try {
		display: flex;
		gap: 10px;
	}
	.try input {
		min-width: 0;
		flex: 1;
	}
	.found {
		display: flex;
		padding: 14px 18px;
		flex-direction: column;
		gap: 10px;
		border-radius: 12px;
		background: var(--hover);
	}
</style>
