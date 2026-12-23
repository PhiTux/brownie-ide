<script lang="ts" module>
	import type { Node } from '@xyflow/svelte';
	import type { Kind } from '../java/source';

	export type ClassNode = Node<{ name: string; kind: Kind; state: 'compiled' | 'stale' | 'error'; active: boolean; chosen: boolean; test: boolean; select: () => void; open: (anchor: HTMLElement) => void }, 'class'>;
</script>

<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import { m } from '../paraglide/messages';
	import { contextMenu } from './contextMenu';

	let { data }: NodeProps<ClassNode> = $props();
	const kinds: Partial<Record<Kind, string>> = { abstract: '«abstract»', interface: '«interface»', enum: '«enum»', record: '«record»', annotation: '«annotation»' };
	const states = { compiled: m.class_compiled, stale: m.class_stale, error: m.class_error };
</script>

<!-- Svelte Flow draws edges only between handles; these are not to be seen. -->
<Handle type="target" position={Position.Top} isConnectable={false} />
<button type="button" class={['class', data.state, data.kind === 'interface' && 'interface', data.active && 'active', data.chosen && 'chosen', data.test && 'test']} aria-haspopup="menu" onclick={data.select} {@attach contextMenu((anchor) => data.open(anchor))}>
	{#if kinds[data.kind]}<span class="kind">{kinds[data.kind]}</span>{/if}
	{#if data.test}<span class="kind">{m.class_test()}</span>{/if}
	<span class="name">{data.name}</span>
	<!-- To be seen are only mistakes; that it is not compiled, the stripes show. -->
	<span class={['state', { 'sr-only': data.state !== 'error' }]}>{states[data.state]()}</span>
</button>
<Handle type="source" position={Position.Bottom} isConnectable={false} />

<style>
	.class {
		display: flex;
		min-width: 104px;
		min-height: 54px;
		padding: 6px 12px;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		border: 3px solid transparent;
		border-radius: 14px;
		background: var(--class) padding-box;
		color: #14201c;
		font: 13px/1.25 var(--sans);
		cursor: grab;
		user-select: none;
		-webkit-touch-callout: none;
	}
	.class.interface {
		border: 2px dashed #9a7200;
	}
	.class.active {
		border: 3px solid var(--accent);
	}
	.class.chosen {
		outline: 4px solid var(--ok);
		outline-offset: 2px;
	}
	.class:active {
		cursor: grabbing;
	}
	.stale {
		background: repeating-linear-gradient(135deg, var(--class) 0 6px, var(--class-stale) 6px 12px) padding-box;
	}
	.error {
		background: repeating-linear-gradient(135deg, #ffc9bf 0 7px, #f5a396 7px 11px) padding-box;
	}
	.test {
		--class: #c4daff;
		--class-stale: #7fa6ea;
	}
	.name {
		font-size: 16px;
		font-weight: 700;
	}
	.stale .name,
	.stale .kind {
		padding: 0 4px;
		background: var(--class);
	}
	.error .name,
	.error .state,
	.error .kind {
		padding: 0 4px;
		background: #ffc9bf;
	}
	:global(.svelte-flow__handle) {
		visibility: hidden;
	}
</style>
