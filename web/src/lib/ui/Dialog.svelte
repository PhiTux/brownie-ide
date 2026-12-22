<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '../paraglide/messages';
	import Close from './icons/Close.svelte';

	interface Props {
		title: string;
		onclose: () => void;
		/** With it, the dialog is a form. */
		onsubmit?: () => void;
		width?: string;
		children: Snippet;
		actions?: Snippet;
	}
	let { title, onclose, onsubmit, width = '420px', children, actions }: Props = $props();
	const id = $props.id();

	function open(dialog: HTMLDialogElement) {
		const closed = () => onclose();
		dialog.addEventListener('close', closed);
		dialog.showModal();
		return () => {
			// Another dialog may have taken its place, which is to stay.
			dialog.removeEventListener('close', closed);
			dialog.close();
		};
	}
</script>

<dialog {@attach open} aria-labelledby={id} style:width onclick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
	<form
		method="dialog"
		onsubmit={(e) => {
			if (!onsubmit) return;
			e.preventDefault();
			onsubmit();
		}}
	>
		<header>
			<h2 {id}>{title}</h2>
			<button type="button" class="close" aria-label={m.action_close()} onclick={(e) => e.currentTarget.closest('dialog')!.close()}><Close /></button>
		</header>
		<div class="body">{@render children()}</div>
		{#if actions}<footer>{@render actions()}</footer>{/if}
	</form>
</dialog>

<style>
	dialog {
		max-width: calc(100vw - 28px);
		max-height: calc(100dvh - 28px);
		padding: 0;
		border: 1px solid var(--strong);
		border-radius: 18px;
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-high);
	}
	dialog::backdrop {
		background: rgb(10 18 15 / 0.35);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 10px 0 22px;
	}
	h2 {
		min-width: 0;
		overflow-wrap: anywhere;
		font-size: 19px;
	}
	.close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		flex: none;
		border: 0;
		border-radius: 12px;
		background: transparent;
		cursor: pointer;
	}
	.close:hover {
		background: var(--hover);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 10px 22px 22px;
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		padding: 0 22px 22px;
	}
</style>
