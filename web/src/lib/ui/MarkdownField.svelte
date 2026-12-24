<script lang="ts">
	import { m } from '../paraglide/messages';
	import Markdown from './Markdown.svelte';
	import { code, link, prefix, wrap, type Change } from './markdown';
	import { noFill } from './noFill';

	/** A field for text in Markdown, with buttons for those who don't know it. */
	let { value = $bindable(), label, placeholder, autofocus = false, oninput }: { value: string; label: string; placeholder?: string; autofocus?: boolean; oninput?: () => void } = $props();
	const id = $props.id();
	let field = $state<HTMLTextAreaElement>();
	let preview = $state(false);
	/** Reading begins at the top, not where the last letter is. */
	function atTop(element: HTMLTextAreaElement) {
		element.setSelectionRange(0, 0);
		element.scrollTop = 0;
	}

	const tools = [
		{ name: m.format_bold(), icon: 'bold', change: (...at: [string, number, number]) => wrap(...at, '**') },
		{ name: m.format_italic(), icon: 'italic', change: (...at: [string, number, number]) => wrap(...at, '*') },
		{ name: m.format_heading(), icon: 'heading', change: (...at: [string, number, number]) => prefix(...at, 'heading') },
		{ name: m.format_list(), icon: 'list', change: (...at: [string, number, number]) => prefix(...at, 'list') },
		{ name: m.format_numbers(), icon: 'numbers', change: (...at: [string, number, number]) => prefix(...at, 'numbers') },
		{ name: m.format_code(), icon: 'code', change: code },
		{ name: m.format_link(), icon: 'link', change: (...at: [string, number, number]) => link(...at, m.format_link_text()) }
	] as const;

	function apply(change: (text: string, from: number, to: number) => Change) {
		if (!field) return;
		const { from, to, insert, select } = change(field.value, field.selectionStart, field.selectionEnd);
		field.focus();
		if (from === to && !insert) return field.setSelectionRange(...select);
		field.setSelectionRange(from, to);
		// Old, but the only way that can be undone with Ctrl+Z.
		if (!document.execCommand(insert ? 'insertText' : 'delete', false, insert) && field.value.slice(from, from + insert.length) !== insert) {
			field.setRangeText(insert, from, to);
			field.dispatchEvent(new Event('input', { bubbles: true }));
		}
		field.setSelectionRange(...select);
	}
	function keydown(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
		const tool = { b: tools[0], i: tools[1] }[e.key.toLowerCase()];
		if (!tool) return;
		e.preventDefault();
		apply(tool.change);
	}
</script>

<div class="editor">
	<label for={id}>{label}</label>
	<div class="bar">
		<div class="tools" role="toolbar" aria-label={m.format_toolbar()}>
			{#each tools as tool (tool.icon)}
				<button type="button" aria-label={tool.name} title={tool.name} disabled={preview} onclick={() => apply(tool.change)}>
					<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
						{#if tool.icon === 'bold'}<path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z" stroke-width="2.4" />
						{:else if tool.icon === 'italic'}<path d="M8.5 4H15M5 16h6.5M12 4 8 16" />
						{:else if tool.icon === 'heading'}<path d="M5 4v12M15 4v12M5 10h10" stroke-width="2.2" />
						{:else if tool.icon === 'list'}<path d="M8 5h9M8 10h9M8 15h9M3.500 5h.01M3.500 10h.01M3.500 15h.01" />
						{:else if tool.icon === 'numbers'}<path d="M9 5h8M9 10h8M9 15h8M3 3.500l1.500-.8V7.500M2.800 12.500c.4-1.300 2.700-1.200 2.500.2-.1.900-1.500 1.600-2.500 3.300h2.700" stroke-width="1.500" />
						{:else if tool.icon === 'code'}<path d="m7 5-5 5 5 5M13 5l5 5-5 5" />
						{:else}<path d="M8.500 11.500a3.500 3.500 0 0 0 5 0l3-3a3.500 3.500 0 0 0-5-5l-1 1M11.500 8.500a3.500 3.500 0 0 0-5 0l-3 3a3.500 3.500 0 0 0 5 5l1-1" />{/if}
					</svg>
				</button>
			{/each}
		</div>
		<button type="button" class="switch" onclick={() => (preview = !preview)}>{preview ? m.format_write() : m.format_preview()}</button>
	</div>
	{#if preview}
		<div class="input shown">{#if value.trim()}<Markdown text={value} />{:else}<p class="muted">{m.format_nothing()}</p>{/if}</div>
	{:else}
		<!-- svelte-ignore a11y_autofocus -->
		<textarea {...noFill} {id} class="input" maxlength="20000" {placeholder} {autofocus} bind:this={field} {@attach atTop} bind:value {oninput} onkeydown={keydown}></textarea>
	{/if}
</div>

<style>
	.editor {
		display: flex;
		min-width: 0;
		flex-direction: column;
		font-size: 15px;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		margin-top: 4px;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
	}
	.bar button {
		display: inline-flex;
		min-width: 36px;
		height: 36px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 9px;
		background: transparent;
		cursor: pointer;
	}
	.bar button:hover:not(:disabled) {
		background: var(--hover);
	}
	.bar button:disabled {
		color: var(--muted);
		opacity: 0.5;
		cursor: default;
	}
	.bar .switch {
		padding: 0 8px;
		color: var(--accent);
		font-weight: 600;
	}
	svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	textarea,
	.shown {
		min-height: 160px;
		margin-top: 2px;
		padding: 10px 12px;
		flex: 1;
		line-height: 1.5;
	}
	textarea {
		color: inherit;
		font: inherit;
		font-size: 16px;
		field-sizing: content;
		max-height: 60vh;
		resize: vertical;
	}
	.shown {
		overflow: auto;
	}
</style>
