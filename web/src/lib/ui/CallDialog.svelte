<script lang="ts">
	import { ArgumentError, parseArgument, shortType, type ArgumentProblem } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { Call, Workspace } from '../workspace.svelte';
	import Dialog from './Dialog.svelte';
	import { signature } from './signature';

	let { workspace, call, onclose }: { workspace: Workspace; call: Call; onclose: () => void } = $props();
	const id = $props.id();
	// The dialog is for one call from beginning to end.
	// svelte-ignore state_referenced_locally
	const { parameters } = call.member;
	const texts = $state(parameters.map(() => ''));
	let problems = $state<(string | null)[]>(parameters.map(() => null));
	const objects = $derived(new Map(workspace.bench.map((object) => [object.name, object.id])));
	const title = $derived(
		call.kind === 'new' ? `new ${signature(call.member, shortType(call.className))}` : `${typeof call.target === 'string' ? shortType(call.target) : call.target.name}.${signature(call.member)}`
	);

	const explain: Record<ArgumentProblem, (type: string) => string> = {
		empty: () => m.argument_empty(),
		integer: () => m.argument_integer(),
		range: (type) => m.argument_range({ type }),
		number: () => m.argument_number(),
		boolean: () => m.argument_boolean(),
		char: () => m.argument_char(),
		array: () => m.argument_array({ example: '{1, 2, 3}' }),
		object: () => m.argument_object()
	};

	function submit() {
		const values = texts.map((text, i) => {
			try {
				problems[i] = null;
				return parseArgument(text, parameters[i].type, objects);
			} catch (error) {
				if (!(error instanceof ArgumentError)) throw error;
				problems[i] = explain[error.problem](shortType(parameters[i].type));
			}
		});
		const wrong = problems.findIndex((problem) => problem);
		if (wrong >= 0) return document.getElementById(`${id}-${wrong}`)?.focus();
		void workspace.call(call, [...texts], values);
		onclose();
	}
</script>

<Dialog {title} {onclose} onsubmit={submit}>
	{#each parameters as parameter, i (i)}
		<div class="field">
			<label for="{id}-{i}"><code>{shortType(parameter.genericType)} {parameter.name}</code></label>
			{#if parameter.type === 'boolean'}
				<select id="{id}-{i}" class="input" bind:value={texts[i]} aria-invalid={!!problems[i]} aria-describedby="{id}-{i}-problem">
					<option value=""></option>
					<option>true</option>
					<option>false</option>
				</select>
			{:else}
				<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
				<input
					id="{id}-{i}"
					class="input code"
					autofocus={i === 0}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					bind:value={texts[i]}
					aria-invalid={!!problems[i]}
					aria-describedby="{id}-{i}-problem"
				/>
			{/if}
			<span id="{id}-{i}-problem" class="error-text" role="status">{problems[i] ?? ''}</span>
		</div>
	{/each}
	{#if objects.size && parameters.some((p) => !/^(int|long|short|byte|char|boolean|float|double|java\.lang\.String)$/.test(p.type))}
		<p class="objects">{m.call_objects({ names: [...objects.keys()].join(', ') })}</p>
	{/if}
	{#snippet actions()}
		<button class="button primary">{call.kind === 'new' ? m.call_create() : m.call_run()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	.code,
	code {
		font-family: var(--mono);
	}
	.objects {
		color: var(--muted);
		font-size: 15px;
	}
</style>
