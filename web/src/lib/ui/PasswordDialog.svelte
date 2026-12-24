<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { User } from '../account/user.svelte';
	import Dialog from './Dialog.svelte';
	import Names from './Names.svelte';
	import PasswordField from './PasswordField.svelte';
	import { noFill } from './noFill';

	/** ondone: gets the password for all of them, or nothing if each gets one that is made up. */
	let { people, ondone, onclose }: { people: User[]; ondone: (password?: string) => void; onclose: () => void } = $props();
	const single = $derived(people.length === 1);
	let own = $state(false);
	let typed = $state('');
</script>

<Dialog title={single ? m.password_for({ name: people[0].name }) : m.password_for_many({ count: people.length })} {onclose} onsubmit={() => ondone(own ? typed : undefined)}>
	{#if !single}<Names {people} />{/if}
	<fieldset>
		<legend class="sr-only">{m.login_password()}</legend>
		<label class="check"><input type="radio" value={false} bind:group={own} />{single ? m.password_random() : m.password_each()}</label>
		<label class="check"><input type="radio" value={true} bind:group={own} />{single ? m.password_own() : m.password_same()}</label>
	</fieldset>
	{#if own}
		<!-- svelte-ignore a11y_autofocus (follows the choice to type one) -->
		<PasswordField label={m.password_new()} autofocus required minlength={8} maxlength={200} {...noFill} autocomplete="new-password" bind:value={typed} />
	{/if}
	<p class="muted">{m.password_for_text()}</p>
	{#snippet actions()}
		<button class="button primary">{m.password_set()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
</style>
