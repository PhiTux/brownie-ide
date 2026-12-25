<script lang="ts">
	import type { Debugger } from '../debugger.svelte';
	import { brief } from '../java/recorded';
	import { shortType } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { RecordedValue } from '../runtime/runtime';
	import Traced from './Traced.svelte';

	interface Props {
		debug: Debugger;
		name: string;
		/** Its type in the code, if it has one there. */
		declared?: string;
		value: RecordedValue;
		changed: boolean;
		/** From the variable to here. */
		path: string;
		depth?: number;
	}
	let { debug, name, declared, value, changed, path, depth = 0 }: Props = $props();
	interface Row {
		name: string;
		declared?: string;
		value: RecordedValue;
		changed: boolean;
		key: string;
	}
	/** More would only make it slow. */
	const LIMIT = 100;
	const objects = $derived(debug.state?.objects ?? {});
	const object = $derived(value.id === undefined ? undefined : objects[value.id]);
	const elements = $derived(object?.elements ?? []);
	const isMap = $derived(object?.kind === 'map');
	/** Next to each other if there is nothing to open in them. */
	const isRow = $derived(!!object?.elements && !isMap && elements.every((e) => e.id === undefined || objects[e.id]?.text !== undefined));
	const rows = $derived.by((): Row[] => {
		if (!object) return [];
		// Classes may have a field of the same name as one above them.
		if (object.fields) return object.fields.map((field, i) => ({ name: field.name, declared: field.declared, value: field, changed: !!field.changed, key: `${i}.${field.name}` }));
		const touched = new Set(object.changed);
		if (!isMap) return elements.slice(0, LIMIT).map((value, i) => ({ name: `[${i}]`, value, changed: touched.has(i), key: String(i) }));
		return Array.from({ length: Math.min(LIMIT, elements.length / 2) }, (_, i) => {
			const name = brief(elements[2 * i], objects);
			return { name, value: elements[2 * i + 1], changed: touched.has(2 * i) || touched.has(2 * i + 1), key: name };
		});
	});
	const more = $derived((object?.length ?? rows.length) - rows.length);
	const open = $derived(rows.length > 0 && debug.isOpen(path, depth === 0));
	/** Something in it has changed, which can't be seen while it is closed. */
	const inside = $derived(!open && rows.some((row) => row.changed));
</script>

<li>
	<div class={['line', { changed: changed || inside }]}>
		{#if rows.length}
			<button type="button" aria-expanded={open} aria-label={name} onclick={() => debug.toggle(path, !open)}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
		{:else}<span class="gap"></span>{/if}
		{#if declared}<span class="type">{shortType(declared)}</span>{/if}
		<span class="name">{name}</span>
		<span class={['value', { object }]}>{brief(value, objects)}</span>
	</div>
	{#if open}
		{#if isRow}
			<ol class="cells">
				{#each rows as row, i (i)}<li class={{ changed: row.changed }}><span>{brief(row.value, objects)}</span><small>{i}</small></li>{/each}
			</ol>
		{:else}
			<ul>
				{#each rows as { key, ...row }, i (i)}<Traced {debug} {...row} path={`${path}/${key}`} depth={depth + 1} />{/each}
			</ul>
		{/if}
		{#if more > 0}<p>{m.debug_more({ count: more })}</p>{/if}
	{/if}
</li>

<style>
	ul,
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul {
		margin-left: 13px;
		padding-left: 8px;
		border-left: 1px solid var(--line);
	}
	.line {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-height: 30px;
		padding: 3px 8px 3px 0;
		border-radius: 8px;
		font: 15px/1.5 var(--mono);
	}
	.changed {
		background: var(--step);
	}
	button {
		position: relative;
		display: inline-flex;
		width: 26px;
		height: 24px;
		flex: none;
		align-items: center;
		align-self: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	button::after {
		position: absolute;
		inset: -4px;
		content: '';
	}
	button:hover {
		background: var(--hover);
	}
	button[aria-expanded='true'] svg {
		rotate: 90deg;
	}
	.gap {
		width: 26px;
		flex: none;
	}
	.type {
		color: var(--type);
	}
	.name {
		font-weight: 600;
	}
	.value {
		min-width: 0;
		margin-left: auto;
		overflow-wrap: anywhere;
		text-align: right;
		white-space: pre-wrap;
	}
	.object {
		color: var(--muted);
	}
	.cells {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 2px 8px 6px 26px;
	}
	.cells li {
		display: flex;
		min-width: 38px;
		flex-direction: column;
		align-items: center;
		padding: 3px 8px 1px;
		border: 1px solid var(--button-line);
		border-radius: 8px;
		font: 15px/1.4 var(--mono);
	}
	.cells .changed {
		border-color: var(--step-line);
	}
	.cells span {
		overflow-wrap: anywhere;
	}
	small {
		color: var(--muted);
		font-size: 12px;
	}
	p {
		padding: 0 8px 6px 26px;
		color: var(--muted);
		font-size: 14px;
	}
</style>
