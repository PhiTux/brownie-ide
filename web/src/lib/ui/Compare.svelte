<script lang="ts">
	import { MergeView } from '@codemirror/merge';
	import { readOnly } from './codemirror';

	/** Two versions of a text side by side. */
	let { path, left, right, leftTitle, rightTitle }: { path: string; left: string; right: string; leftTitle: string; rightTitle: string } = $props();

	function show(parent: HTMLElement) {
		const view = new MergeView({
			parent,
			a: { doc: left, extensions: readOnly(leftTitle, path) },
			b: { doc: right, extensions: readOnly(rightTitle, path) },
			collapseUnchanged: { margin: 4, minSize: 6 }
		});
		return () => view.destroy();
	}
</script>

<div class="compare">
	<div class="titles"><strong>{leftTitle}</strong><strong>{rightTitle}</strong></div>
	<div class="view" {@attach show}></div>
</div>

<style>
	.compare {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: 12px;
		overflow: hidden;
	}
	.titles {
		display: grid;
		grid-template-columns: 1fr 1fr;
		padding: 8px 14px;
		border-bottom: 1px solid var(--line);
		font-size: 15px;
	}
	.view {
		min-height: 0;
		flex: 1;
		overflow: auto;
	}
	.view :global(.cm-changedLine) {
		background: color-mix(in srgb, var(--accent) 12%, transparent) !important;
	}
	.view :global(.cm-changedText) {
		background: color-mix(in srgb, var(--accent) 28%, transparent) !important;
	}
	.view :global(.cm-collapsedLines) {
		background: var(--hover);
		color: var(--muted);
	}
</style>
