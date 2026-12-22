<script lang="ts">
	import { shortType } from '../java/values';
	import { m } from '../paraglide/messages';
	import type { BenchObject, Call, Workspace } from '../workspace.svelte';
	import type { MenuContent } from './Menu.svelte';
	import { signature } from './signature';

	interface Props {
		workspace: Workspace;
		openMenu: (menu: MenuContent) => void;
		call: (call: Call) => void;
		inspect: (object: BenchObject) => void;
	}
	let { workspace, openMenu, call, inspect }: Props = $props();

	async function open(object: BenchObject, anchor: HTMLElement) {
		// While the program runs, only looking is possible.
		await workspace.settle();
		const groups = workspace.running ? [] : await workspace.methodsOf(object.type).catch(() => []);
		const items = (methods: (typeof groups)[number]['methods']) =>
			methods.map((member) => ({ text: `${shortType(member.genericReturnType)} ${signature(member)}`, code: true, run: () => call({ kind: 'method', target: object, member }) }));
		const own = groups[0]?.type === object.type ? groups[0] : undefined;
		openMenu({
			label: m.bench_menu({ name: object.name }),
			anchor,
			main: own ? items(own.methods) : [],
			empty: workspace.running ? m.runtime_running() : m.bench_no_methods(),
			groups: groups.filter((group) => group !== own).map((group) => ({ title: m.bench_inherited({ type: shortType(group.type) }), items: items(group.methods) })),
			more: [
				{ text: m.bench_inspect(), run: () => inspect(object) },
				{ text: m.bench_remove(), run: () => workspace.removeFromBench(object) }
			]
		});
	}
</script>

<section class="card" aria-labelledby="bench-title">
	<h2 id="bench-title">{m.bench_title()}</h2>
	{#if workspace.bench.length}
		<ul>
			{#each workspace.bench as object (object.name)}
				<li>
					<button type="button" aria-haspopup="menu" onclick={(e) => void open(object, e.currentTarget)}>
						<strong>{object.name}</strong>
						<span>{shortType(object.type)}</span>
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p>{m.bench_empty()}</p>
	{/if}
</section>

<style>
	section {
		max-height: 260px;
		min-height: 148px;
		overflow: auto;
		padding: 14px 20px 18px;
	}
	h2 {
		margin-bottom: 10px;
		font-size: 16px;
		font-weight: 600;
	}
	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button {
		display: flex;
		min-width: 120px;
		min-height: 62px;
		padding: 8px 18px;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 31px;
		background: var(--object);
		color: #fff;
		font-size: 14px;
		line-height: 1.3;
		cursor: pointer;
	}
	button:hover {
		background: color-mix(in srgb, var(--object) 88%, black);
	}
	strong {
		font-size: 16px;
	}
	p {
		max-width: 30em;
		color: var(--muted);
		font-size: 15px;
	}
</style>
