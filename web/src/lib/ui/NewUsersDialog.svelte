<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import { explain } from '../account/api';
	import Dialog from './Dialog.svelte';
	import { parsePeople } from './people';

	interface Props {
		title?: string;
		roles: User['role'][];
		/** Makes the accounts and closes the dialog. */
		create: (people: { name: string; login: string; role: User['role'] }[]) => Promise<void>;
		onclose: () => void;
	}
	let { title = m.user_new(), roles, create, onclose }: Props = $props();
	const names = { admin: m.role_admin, teacher: m.role_teacher, student: m.role_student };
	let text = $state('');
	let role = $state<User['role']>('student');
	let problem = $state('');
	let busy = $state(false);
	const people = $derived(parsePeople(text));
	const id = $props.id();

	async function submit() {
		if (busy || !people.length) return;
		busy = true;
		problem = '';
		try {
			await create(people.map((person) => ({ ...person, role })));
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
		<textarea {id} class="input" rows="8" autofocus spellcheck="false" placeholder={m.user_list_example()} bind:value={text}></textarea>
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
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy || !people.length}>{m.user_create({ count: people.length })}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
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
