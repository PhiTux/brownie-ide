<script lang="ts" module>
	export interface Option {
		value: string;
		text: string;
		/** Tells apart those with the same text. */
		hint?: string;
	}
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';
	import { noFill } from './noFill';

	interface Props {
		label: string;
		options: Option[];
		value?: string;
		autofocus?: boolean;
		/** For more than one: gets each choice, and the field is empty again. */
		onchoose?: (value: string) => void;
	}
	let { label, options, value = $bindable(''), autofocus = false, onchoose }: Props = $props();
	const id = $props.id();
	/** What is being typed; null: the choice is shown. */
	let typed = $state<string | null>(null);
	let open = $state(false);
	let active = $state(-1);
	let input: HTMLInputElement;
	const chosen = $derived(onchoose ? undefined : options.find((option) => option.value === value));
	const shown = $derived.by(() => {
		const words = (typed ?? '').toLowerCase().split(/\s+/).filter(Boolean);
		return options.filter((option) => words.every((word) => `${option.text} ${option.hint ?? ''}`.toLowerCase().includes(word)));
	});

	function show() {
		if (open) return;
		open = true;
		active = typed === null ? shown.findIndex((option) => option === chosen) : -1;
	}
	function close() {
		open = false;
		typed = null;
	}
	function choose(option: Option) {
		if (onchoose) onchoose(option.value);
		else value = option.value;
		close();
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!open) return show();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			if (shown.length) active = active < 0 && step < 0 ? shown.length - 1 : (active + step + shown.length) % shown.length;
		} else if (e.key === 'Enter' && open) {
			// It chooses, and doesn't send the form yet.
			e.preventDefault();
			if (shown[active]) choose(shown[active]);
		} else if (e.key === 'Escape' && open) {
			// Only the list closes, not the dialog.
			e.preventDefault();
			e.stopPropagation();
			close();
		}
	}

	/** Above everything, so that no dialog cuts it off. */
	function place(list: HTMLElement) {
		list.showPopover();
		const update = () => {
			const { left, top, bottom, width } = input.getBoundingClientRect();
			const below = innerHeight - bottom - 12;
			const down = below >= Math.min(list.scrollHeight, 220) || below >= top - 12;
			list.style.maxHeight = `${Math.max(90, Math.min(320, down ? below : top - 12))}px`;
			list.style.left = `${left}px`;
			list.style.width = `${width}px`;
			list.style.top = down ? `${bottom + 4}px` : `${top - 4 - list.offsetHeight}px`;
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(list.firstElementChild!);
		addEventListener('resize', update);
		addEventListener('scroll', update, true);
		return () => {
			observer.disconnect();
			removeEventListener('resize', update);
			removeEventListener('scroll', update, true);
		};
	}
	const intoView = (item: HTMLElement) => item.scrollIntoView({ block: 'nearest' });
</script>

<div class="field">
	<label for={id}>{label}</label>
	<div class="box">
		<!-- svelte-ignore a11y_autofocus (in a dialog the user opened to type here) -->
		<input
			{id}
			bind:this={input}
			type="search"
			class="input"
			role="combobox"
			aria-expanded={open}
			aria-controls="{id}-list"
			aria-autocomplete="list"
			aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
			{autofocus}
			{...noFill}
			autocapitalize="off"
			spellcheck="false"
			placeholder={chosen?.text ?? m.choose_search()}
			value={typed ?? chosen?.text ?? ''}
			oninput={(e) => {
				typed = e.currentTarget.value;
				open = true;
				active = shown.length ? 0 : -1;
			}}
			onclick={(e) => {
				e.currentTarget.select();
				show();
			}}
			onblur={close}
			{onkeydown}
		/>
		<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4 6 8 10 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
	</div>
	{#if open}
		<div class="list" popover="manual" {@attach place}>
			<div id="{id}-list" role="listbox" aria-label={label}>
				{#each shown as option, i (option.value)}
					<!-- The keyboard stays in the field. -->
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
					<div
						id="{id}-{i}"
						class={['option', { active: i === active }]}
						role="option"
						aria-selected={option === chosen}
						onmousedown={(e) => e.preventDefault()}
						onclick={() => choose(option)}
						{@attach i === active && intoView}
					>
						{option.text}{#if option.hint}<span class="muted">{option.hint}</span>{/if}
					</div>
				{:else}<p class="muted">{m.home_nothing_found()}</p>{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.box {
		position: relative;
		display: flex;
	}
	input {
		width: 100%;
		padding-right: 34px;
		text-overflow: ellipsis;
	}
	/* The arrow is there already. */
	input::-webkit-search-cancel-button {
		display: none;
	}
	svg {
		position: absolute;
		top: 50%;
		right: 13px;
		margin-top: -6px;
		pointer-events: none;
	}
	.list {
		position: fixed;
		inset: auto;
		margin: 0;
		padding: 5px;
		overflow: auto;
		border: 1px solid var(--strong);
		border-radius: 12px;
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-high);
	}
	.option,
	p {
		padding: 9px 10px;
		font-size: 16px;
	}
	.option {
		display: flex;
		min-height: 42px;
		flex-direction: column;
		justify-content: center;
		border-radius: 8px;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.option .muted {
		font-size: 14px;
	}
	.option:hover {
		background: var(--hover);
	}
	.option.active {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	.option[aria-selected='true'] {
		font-weight: 600;
	}
</style>
