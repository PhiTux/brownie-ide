<script lang="ts">
	import { formatValue, isObject, shortType, type JavaValue } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { Field, Inspection } from '../runtime/runtime';
	import type { BenchObject, Workspace } from '../workspace.svelte';
	import Dialog from './Dialog.svelte';

	let { workspace, object, onclose }: { workspace: Workspace; object: BenchObject; onclose: () => void } = $props();

	interface Step {
		name: string;
		type: string;
		id: number;
	}
	// svelte-ignore state_referenced_locally
	let path = $state.raw<Step[]>([object]);
	let content = $state.raw<Inspection | null>(null);
	let gone = $state(false);
	const step = $derived(path.at(-1)!);

	async function load(target: Step) {
		try {
			const loaded = await workspace.inspect({ id: target.id });
			if (target === step) content = loaded;
		} catch {
			gone = true;
		}
	}
	$effect(() => {
		content = null;
		void load(step);
	});

	async function more() {
		const next = await workspace.inspect({ id: step.id }, content!.elements!.length);
		content = { ...content!, elements: [...content!.elements!, ...next.elements!] };
	}

	/** Own fields first, then those of each superclass; none of the JDK's. */
	const groups = $derived.by(() => {
		const result = new Map<string, Field[]>();
		const fields = content?.fields ?? [];
		const isJdk = (name: string) => /^(java|javax|sun|jdk|com\.sun)\./.test(name);
		const own = fields.filter((field) => !isJdk(field.declaringClass));
		for (const field of own.length || !isJdk(step.type) ? own : fields) result.set(field.declaringClass, [...(result.get(field.declaringClass) ?? []), field]);
		return [...result];
	});
	const open = (name: string, value: JavaValue) => (path = [...path, { name, type: value.type, id: value.id! }]);
</script>

{#snippet valueOf(name: string, value: JavaValue)}
	{#if isObject(value)}
		<button type="button" onclick={() => open(name, value)}>{formatValue(value)}</button>
	{:else}<strong>{formatValue(value)}</strong>{/if}
{/snippet}

<Dialog title={m.inspect_title({ name: path.map((s, i) => (i && !s.name.startsWith('[') ? '.' : '') + s.name).join('') })} {onclose} width="480px">
	<p class="type">{shortType(step.type)}</p>
	{#if gone}
		<p>{m.inspect_gone()}</p>
	{:else if content?.elements}
		<dl>
			{#each content.elements as value, i (i)}
				<div><dt>[{i}]</dt><dd>{@render valueOf(`[${i}]`, value)}</dd></div>
			{/each}
		</dl>
		{#if content.elements.length < (content.length ?? 0)}<button type="button" class="button" onclick={more}>{m.inspect_more()}</button>{/if}
	{:else if content}
		{#each groups as [declaring, fields] (declaring)}
			{#if declaring !== step.type}<h3>{m.inspect_inherited({ type: shortType(declaring) })}</h3>{/if}
			<dl>
				{#each fields as field (field.name)}
					<div>
						<dt><span>{field.modifiers.includes('static') ? 'static ' : ''}{shortType(field.genericType)}</span> {field.name}</dt>
						<dd>{@render valueOf(field.name, field.value)}</dd>
					</div>
				{/each}
			</dl>
		{:else}<p>{m.inspect_empty()}</p>{/each}
	{/if}
	{#snippet actions()}
		{#if path.length > 1}<button type="button" class="button" onclick={() => (path = path.slice(0, -1))}>{m.inspect_back()}</button>{/if}
		<button type="button" class="button" onclick={() => void load(step)}>{m.inspect_refresh()}</button>
	{/snippet}
</Dialog>

<style>
	.type,
	h3 {
		color: var(--muted);
		font-size: 15px;
		font-weight: 400;
	}
	dl {
		margin: 0;
		font: 15px/1.5 var(--mono);
	}
	dl div {
		display: flex;
		min-height: 36px;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		border-bottom: 1px solid var(--line);
	}
	dt span {
		color: var(--type);
	}
	dd {
		margin: 0;
		text-align: right;
		overflow-wrap: anywhere;
	}
	dd button {
		min-height: 32px;
		padding: 0 4px;
		border: 0;
		background: transparent;
		color: var(--accent);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
</style>
