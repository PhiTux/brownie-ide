<script lang="ts">
	import { ArgumentError, parseArgument, shortType, straighten, type ArgumentProblem } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { Call, Workspace } from '../workspace.svelte';
	import Dialog from './Dialog.svelte';
	import { signature } from './signature';
	import { noFill } from './noFill';

	let { workspace, call, onclose }: { workspace: Workspace; call: Call; onclose: () => void } = $props();
	const id = $props.id();
	// The dialog is for one call from beginning to end.
	// svelte-ignore state_referenced_locally
	const { parameters } = call.member;
	/** Of the new object. */
	// svelte-ignore state_referenced_locally
	let name = $state(call.kind === 'new' ? workspace.freeName(shortType(call.className)) : '');
	let nameProblem = $state('');
	const texts = $state(parameters.map(() => ''));
	let problems = $state<(string | null)[]>(parameters.map(() => null));
	const objects = $derived(new Map(workspace.bench.map((object) => [object.name, object.id])));
	const title = $derived(
		call.kind === 'new' ? `new ${signature(call.member, shortType(call.className))}` : `${typeof call.target === 'string' ? shortType(call.target) : call.target.name}.${signature(call.member)}`
	);

	const explain: Record<ArgumentProblem, (type: string) => string> = {
		empty: () => m.argument_empty(),
		string: () => m.argument_string({ example: '"Text"' }),
		integer: () => m.argument_integer(),
		range: (type) => m.argument_range({ type }),
		long: () => m.argument_long(),
		comma: () => m.argument_comma(),
		double: () => m.argument_double(),
		float: () => m.argument_float(),
		number: () => m.argument_number(),
		boolean: () => m.argument_boolean(),
		char: () => m.argument_char({ example: "'a'" }),
		array: () => m.argument_array({ example: '{1, 2, 3}' }),
		object: () => m.argument_object()
	};

	let checking = false;
	async function submit() {
		if (checking) return;
		const found = call.kind === 'new' ? workspace.objectNameProblem(name.trim()) : null;
		nameProblem = found === 'taken' ? m.object_name_taken() : found ? m.object_name_invalid() : '';
		texts.forEach((text, i) => (texts[i] = straighten(text)));
		const values = texts.map((text, i) => {
			try {
				problems[i] = null;
				return parseArgument(text, parameters[i].type, objects);
			} catch (error) {
				if (!(error instanceof ArgumentError)) throw error;
				problems[i] = explain[error.problem](shortType(parameters[i].type));
			}
		});
		checking = true;
		for (const [i, value] of values.entries()) {
			const object = value && typeof value === 'object' && 'id' in value && workspace.bench.find(({ id }) => id === value.id);
			if (object && !(await workspace.accepts(parameters[i].type, object.type))) problems[i] = m.argument_type({ name: object.name, type: shortType(parameters[i].type) });
		}
		checking = false;
		if (nameProblem) return document.getElementById(`${id}-name`)?.focus();
		const wrong = problems.findIndex((problem) => problem);
		if (wrong >= 0) return document.getElementById(`${id}-${wrong}`)?.focus();
		void workspace.call(call, [...texts], values, name.trim());
		onclose();
	}
</script>

<Dialog {title} {onclose} onsubmit={submit}>
	{#if call.kind === 'new'}
		<div class="field">
			<label for="{id}-name">{m.object_name()}</label>
			<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
			<input
				id="{id}-name"
				class="input code"
				autofocus={!parameters.length}
				{...noFill}
				autocapitalize="off"
				spellcheck="false"
				bind:value={name}
				onfocus={(e) => e.currentTarget.select()}
				aria-invalid={!!nameProblem}
				aria-describedby="{id}-name-problem"
			/>
			<span id="{id}-name-problem" class="error-text" role="status">{nameProblem}</span>
		</div>
	{/if}
	{#each parameters as parameter, i (i)}
		<div class="field">
			<label for="{id}-{i}"><code>{shortType(parameter.genericType)} {parameter.name}</code></label>
			{#if parameter.type === 'boolean'}
				<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
				<select id="{id}-{i}" class="input" autofocus={i === 0} bind:value={texts[i]} aria-invalid={!!problems[i]} aria-describedby="{id}-{i}-problem">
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
					{...noFill}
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
