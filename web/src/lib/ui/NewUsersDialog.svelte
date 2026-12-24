<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import { explain } from '../account/api';
	import { titleOf, type Course } from '../account/teaching';
	import Dialog from './Dialog.svelte';
	import PasswordField from './PasswordField.svelte';
	import PickSeveral from './PickSeveral.svelte';
	import { parsePeople } from './people';
	import { noFill } from './noFill';

	interface Props {
		title?: string;
		roles: User['role'][];
		/** Those they can come into right away. */
		courses?: Course[];
		/** One of them that is likely meant. */
		course?: string;
		/** Makes the accounts and closes the dialog. */
		create: (people: { name: string; login: string; role: User['role']; password?: string; temporary: boolean }[], courses: string[]) => Promise<void>;
		onclose: () => void;
	}
	let { title = m.user_new(), roles, courses = [], course, create, onclose }: Props = $props();
	const names = { admin: m.role_admin, teacher: m.role_teacher, student: m.role_student };
	let text = $state('');
	// svelte-ignore state_referenced_locally
	let places = $state.raw(courses.filter((c) => c.id === course).map((c) => c.id));
	let role = $state<User['role']>('student');
	/** Whether all get the same password. */
	let same = $state(false);
	let password = $state('');
	let problem = $state('');
	let busy = $state(false);
	const people = $derived(parsePeople(text));
	const id = $props.id();

	async function submit() {
		if (busy || !people.length) return;
		busy = true;
		problem = '';
		try {
			await create(people.map((person) => ({ ...person, role, temporary: true, ...(same && { password }) })), role === 'admin' ? [] : places);
		} catch (error) {
			problem = explain(error);
			busy = false;
		}
	}
</script>

<Dialog {title} {onclose} onsubmit={submit} width="560px">
	{#if roles.length > 1}
		<label class="field">
			{m.user_role()}
			<select class="input" bind:value={role}>{#each roles as r (r)}<option value={r}>{names[r]()}</option>{/each}</select>
		</label>
	{/if}
	<div class="field">
		<label for={id}>{m.user_list()}</label>
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<textarea {...noFill} {id} class="input" rows="8" autofocus spellcheck="false" placeholder={m.user_list_example()} bind:value={text}></textarea>
		<span class="muted">{m.user_list_hint()}</span>
	</div>
	<label class="link-button file">
		{m.user_list_file()}
		<input
			type="file"
			accept=".csv,.txt"
			class="sr-only"
			onchange={async (e) => {
				const file = e.currentTarget.files?.[0];
				if (!file) return;
				const data = await file.arrayBuffer();
				try {
					text = new TextDecoder('utf-8', { fatal: true }).decode(data);
				} catch {
					text = new TextDecoder('windows-1252').decode(data); // from Excel
				}
			}}
		/>
	</label>
	{#if courses.length && role !== 'admin'}
		<PickSeveral label={role === 'teacher' ? m.user_courses_teacher() : m.user_courses()} options={courses.map((c) => ({ value: c.id, text: titleOf(c) }))} bind:chosen={places} dropText={(name) => m.user_courses_drop({ name })} />
	{/if}
	<fieldset>
		<legend>{m.password_first()}</legend>
		<label class="check"><input type="radio" value={false} bind:group={same} />{m.password_each()}</label>
		<label class="check"><input type="radio" value={true} bind:group={same} />{m.password_same()}</label>
	</fieldset>
	{#if same}
		<!-- svelte-ignore a11y_autofocus (follows the choice to type one) -->
		<PasswordField label={m.password_new()} autofocus required minlength={8} maxlength={200} {...noFill} autocomplete="new-password" bind:value={password} />
		<p class="muted">{m.password_same_hint()}</p>
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy || !people.length}>{m.user_create({ count: people.length })}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-size: 15px;
	}
	textarea {
		padding: 10px 12px;
		resize: vertical;
	}
	.file {
		align-self: flex-start;
	}
	.file:focus-within {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
</style>
