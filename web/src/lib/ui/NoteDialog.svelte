<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import Dialog from './Dialog.svelte';
	import Names from './Names.svelte';
	import { noFill } from './noFill';

	/** The note about people, which all teachers and administrators share. */
	let { people, ondone, onclose }: { people: (User & { note: string })[]; /** Gets the new note of each. */ ondone: (noteOf: (person: { note: string }) => string) => void; onclose: () => void } = $props();
	const single = $derived(people.length === 1);
	// svelte-ignore state_referenced_locally
	let text = $state(people.length === 1 ? people[0].note : '');
	/** Whether what others have in their notes already is kept. */
	let add = $state(true);
	const noted = $derived(people.filter((person) => person.note).length);

	function submit() {
		const written = text.trim();
		const adding = !single && add && noted > 0;
		if (adding && !written) return;
		ondone(({ note }) => (adding && note ? `${note}\n${written}` : written));
		onclose();
	}
</script>

<Dialog title={single ? m.note_for({ name: people[0].name }) : m.note_for_many({ count: people.length })} {onclose} onsubmit={submit}>
	{#if !single}<Names {people} />{/if}
	<label class="field">
		{m.note()}
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<textarea {...noFill} class="input" rows="5" maxlength="2000" autofocus placeholder={m.note_example()} bind:value={text}></textarea>
	</label>
	{#if !single && noted}
		<fieldset>
			<legend>{m.note_existing({ count: noted })}</legend>
			<label class="check"><input type="radio" value={true} bind:group={add} />{m.note_add()}</label>
			<label class="check"><input type="radio" value={false} bind:group={add} />{m.note_replace()}</label>
		</fieldset>
	{/if}
	<p class="muted">{m.note_shared()}</p>
	{#snippet actions()}
		<button class="button primary">{m.action_save()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	textarea {
		padding: 10px 12px;
		resize: vertical;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-size: 15px;
	}
</style>
