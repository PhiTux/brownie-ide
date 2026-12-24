<script lang="ts">
	import type { Kind } from '../java/source';
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	interface Props {
		/** The present name when renaming; otherwise a class is created. */
		current?: string;
		/** Whether to offer a test class. */
		tests?: boolean;
		problemWith: (name: string) => 'invalid' | 'taken' | null;
		ondone: (name: string, kind: Kind | 'test') => void;
		onclose: () => void;
	}
	let { current, tests = false, problemWith, ondone, onclose }: Props = $props();
	const id = $props.id();
	// svelte-ignore state_referenced_locally
	let name = $state(current ?? '');
	let kind = $state<Kind | 'test'>('class');
	let problem = $state('');
	const kinds = $derived<[Kind | 'test', string][]>([
		['class', m.kind_class()],
		['abstract', m.kind_abstract()],
		['interface', m.kind_interface()],
		['enum', m.kind_enum()],
		['record', m.kind_record()],
		...(tests ? [['test', m.kind_test()] as ['test', string]] : [])
	]);

	function submit() {
		const wanted = name.trim();
		const found = problemWith(wanted);
		if (found) {
			problem = found === 'taken' ? m.class_name_taken() : m.class_name_invalid();
			document.getElementById(`${id}-name`)?.focus();
			return;
		}
		ondone(wanted, kind);
		onclose();
	}
</script>

<Dialog title={current ? m.class_rename() : m.class_new()} {onclose} onsubmit={submit}>
	<div class="field">
		<label for="{id}-name">{m.class_name()}</label>
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<input id="{id}-name" class="input" autofocus {...noFill} spellcheck="false" bind:value={name} aria-invalid={!!problem} aria-describedby="{id}-problem" />
		<span id="{id}-problem" class="error-text" role="status">{problem}</span>
	</div>
	{#if !current}
		<div class="field">
			<label for="{id}-kind">{m.class_kind()}</label>
			<select id="{id}-kind" class="input" bind:value={kind}>
				{#each kinds as [value, text] (value)}<option {value}>{text}</option>{/each}
			</select>
		</div>
	{/if}
	{#snippet actions()}
		<button class="button primary">{current ? m.action_rename() : m.project_create()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>
