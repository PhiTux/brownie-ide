<script lang="ts">
	import { untrack } from 'svelte';
	import { formatValue, isObject, shortType, type JavaValue } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { Field, Inspection } from '../runtime/runtime';
	import type { BenchObject, Workspace } from '../workspace.svelte';
	import Close from './icons/Close.svelte';

	interface Props {
		workspace: Workspace;
		object: BenchObject;
		/** On the bench; the window opens above it. */
		anchor: HTMLElement;
		/** The larger, the farther in front. */
		level: number;
		onfront: () => void;
		onclose: () => void;
	}
	let { workspace, object, anchor, level, onfront, onclose }: Props = $props();
	const id = $props.id();

	/** From the object on the bench to the one that is shown. */
	interface Step {
		name: string;
		/** The class that declares the field; none for an element. */
		declaring?: string;
		index?: number;
	}
	let path = $state.raw<Step[]>([]);
	let content = $state.raw<Inspection | null>(null);
	let type = $state('');
	let gone = $state(false);
	let newest = 0;

	/** Reads everything again, from the object on the bench on: a field may have another object by now. */
	async function load() {
		const number = ++newest;
		const steps = path;
		const known = content?.elements?.length ?? 0;
		try {
			let target = { id: object.id, type: object.type };
			let reached = 0;
			for (const { name, declaring, index } of steps) {
				const { fields, elements } = await workspace.inspect(target, index);
				const value = index === undefined ? fields?.find((f) => f.name === name && f.declaringClass === declaring)?.value : elements?.[0];
				if (!value || !isObject(value)) break;
				target = { id: value.id!, type: value.type };
				reached++;
			}
			const loaded = await workspace.inspect(target);
			while (loaded.elements && reached === steps.length && loaded.elements.length < Math.min(known, loaded.length ?? 0)) {
				loaded.elements.push(...(await workspace.inspect(target, loaded.elements.length)).elements!);
			}
			if (number !== newest) return;
			if (reached < steps.length) path = steps.slice(0, reached);
			content = loaded;
			type = target.type;
			gone = false;
		} catch {
			// While Java is busy, what is there may stay.
			if (number === newest && !content) gone = true;
		}
	}
	function go(steps: Step[]) {
		path = steps;
		content = null;
		void load();
	}
	async function more() {
		const number = newest;
		const { elements = [] } = await workspace.inspect({ id: content!.id! }, content!.elements!.length);
		if (number === newest) content = { ...content!, elements: [...content!.elements!, ...elements] };
	}

	// After every call, and all the time while a program runs or has a window.
	$effect(() => {
		void workspace.calls;
		const active = workspace.canStop;
		let timer: ReturnType<typeof setTimeout>;
		let ended = false;
		const loop = async () => {
			await load();
			if (active && !ended) timer = setTimeout(loop, 300);
		};
		untrack(() => void loop());
		return () => {
			ended = true;
			clearTimeout(timer);
		};
	});

	/** Own fields first, then those of each superclass; none of the JDK's. */
	const groups = $derived.by(() => {
		const result = new Map<string, Field[]>();
		const fields = content?.fields ?? [];
		const isJdk = (name: string) => /^(java|javax|sun|jdk|com\.sun)\./.test(name);
		const own = fields.filter((field) => !isJdk(field.declaringClass));
		for (const field of own.length || !isJdk(type) ? own : fields) result.set(field.declaringClass, [...(result.get(field.declaringClass) ?? []), field]);
		return [...result];
	});
	const title = $derived(object.name + path.map((s) => (s.index === undefined ? '.' : '') + s.name).join(''));

	// ---- the place on the screen ----

	/** Of the lower left corner, so that it grows away from the object. */
	let place = $state.raw({ left: 0, bottom: 0 });
	let panel: HTMLElement;

	function put(left: number, bottom: number) {
		// The title bar stays within reach.
		place = {
			left: Math.max(8, Math.min(left, innerWidth - panel.offsetWidth - 8)),
			bottom: Math.max(8, Math.min(bottom, innerHeight - Math.min(panel.offsetHeight, 200) - 8))
		};
	}
	function start() {
		untrack(() => {
			const from = anchor.getBoundingClientRect();
			if (from.top >= 220) put(from.left, innerHeight - from.top + 8);
			else put(from.right + 8, innerHeight - from.bottom);
		});
		// The fields come later and may need more room.
		const observer = new ResizeObserver(() => put(place.left, place.bottom));
		observer.observe(panel);
		return () => observer.disconnect();
	}
	function drag(e: PointerEvent & { currentTarget: HTMLElement }) {
		if (e.button !== 0 || (e.target as Element).closest('button')) return;
		const header = e.currentTarget;
		const [x, y] = [place.left - e.clientX, place.bottom + e.clientY];
		header.setPointerCapture(e.pointerId);
		const move = (e: PointerEvent) => put(x + e.clientX, y - e.clientY);
		header.addEventListener('pointermove', move);
		header.addEventListener('lostpointercapture', () => header.removeEventListener('pointermove', move), { once: true });
	}
</script>

<svelte:window onresize={() => put(place.left, place.bottom)} />

{#snippet valueOf(step: Step, value: JavaValue)}
	{#if isObject(value)}
		<button type="button" class="value" onclick={() => go([...path, step])}>{formatValue(value)}</button>
	{:else}<strong>{formatValue(value)}</strong>{/if}
{/snippet}

<!-- Not a dialog: one works on with the object while it is open. -->
<section aria-labelledby={id} style:left="{place.left}px" style:bottom="{place.bottom}px" style:max-height="calc(100dvh - {place.bottom + 8}px)" style:z-index={level} onpointerdowncapture={onfront} bind:this={panel} {@attach start}>
	<!-- svelte-ignore a11y_no_static_element_interactions (moving it is only a convenience) -->
	<header onpointerdown={drag}>
		<h2 {id}>{m.inspect_title({ name: title })}</h2>
		<button type="button" class="close" aria-label={m.action_close()} onclick={onclose}><Close /></button>
	</header>
	<div class="body">
		<p class="type">
			{shortType(type || object.type)}
			{#if path.length}<button type="button" class="value" onclick={() => go(path.slice(0, -1))}>{m.inspect_back()}</button>{/if}
		</p>
		{#if gone}
			<p>{m.inspect_gone()}</p>
		{:else if content?.elements}
			<dl>
				{#each content.elements as value, i (i)}
					<div><dt>[{i}]</dt><dd>{@render valueOf({ name: `[${i}]`, index: i }, value)}</dd></div>
				{/each}
			</dl>
			{#if content.elements.length < (content.length ?? 0)}<button type="button" class="button" onclick={more}>{m.inspect_more()}</button>{/if}
		{:else if content}
			{#each groups as [declaring, fields] (declaring)}
				{#if declaring !== type}<h3>{m.inspect_inherited({ type: shortType(declaring) })}</h3>{/if}
				<dl>
					{#each fields as field (field.name)}
						<div>
							<dt><span>{field.modifiers.includes('static') ? 'static ' : ''}{shortType(field.genericType)}</span> {field.name}</dt>
							<dd>{@render valueOf({ name: field.name, declaring: field.declaringClass }, field.value)}</dd>
						</div>
					{/each}
				</dl>
			{:else}<p>{m.inspect_empty()}</p>{/each}
		{/if}
	</div>
</section>

<style>
	section {
		position: absolute;
		display: flex;
		width: max-content;
		min-width: min(280px, calc(100vw - 16px));
		max-width: min(440px, calc(100vw - 16px));
		flex-direction: column;
		border: 1px solid var(--strong);
		border-radius: 16px;
		background: var(--surface);
		box-shadow: var(--shadow-high);
		pointer-events: auto;
	}
	header {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding-left: 16px;
		border-bottom: 1px solid var(--line);
		cursor: move;
		touch-action: none;
		user-select: none;
	}
	h2 {
		min-width: 0;
		overflow-wrap: anywhere;
		font-size: 16px;
		font-weight: 600;
	}
	.close {
		display: inline-flex;
		width: 44px;
		height: 44px;
		flex: none;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 16px;
		background: transparent;
		cursor: pointer;
	}
	.close:hover {
		background: var(--hover);
	}
	.body {
		min-height: 0;
		padding: 8px 16px 12px;
		overflow: auto;
	}
	.type,
	h3 {
		color: var(--muted);
		font-size: 15px;
		font-weight: 400;
	}
	.type {
		display: flex;
		justify-content: space-between;
	}
	dl {
		margin: 0;
		font: 15px/1.5 var(--mono);
	}
	dl div {
		display: flex;
		min-height: 34px;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		border-bottom: 1px solid var(--line);
	}
	dl div:last-child {
		border-bottom: 0;
	}
	dt span {
		color: var(--type);
	}
	dd {
		margin: 0;
		text-align: right;
		overflow-wrap: anywhere;
	}
	.value {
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
