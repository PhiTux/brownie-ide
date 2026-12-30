<script lang="ts" module>
	export interface MenuItem {
		text: string;
		/** Java code, in the code font. */
		code?: boolean;
		danger?: boolean;
		run: () => void;
	}
	/** Items under a heading that opens them. */
	export interface MenuGroup {
		title: string;
		items: MenuItem[];
	}
	/** One of a few, which stays visible. */
	export interface MenuChoice {
		title: string;
		options: { value: string; text: string }[];
		current: string;
		choose: (value: string) => void;
	}
	/** Can be on or off, and stays visible. */
	export interface MenuCheck {
		text: string;
		checked: boolean;
		change: (on: boolean) => void;
	}
	export interface MenuContent {
		label: string;
		/** What it opened from. */
		anchor: HTMLElement;
		/** Where on the screen, if not at the anchor. */
		at?: { x: number; y: number };
		main: MenuItem[];
		/** Whether main is shown as buttons, to tell them from the settings below. */
		buttons?: boolean;
		checks?: MenuCheck[];
		/** Shown instead of main, if that is empty. */
		empty?: string;
		groups?: MenuGroup[];
		choices?: MenuChoice[];
		more?: MenuItem[];
	}

	/** From what the last menu opened. */
	let latest: HTMLElement | null = null;
</script>

<script lang="ts">
	let { label, anchor, at, main, buttons = false, checks = [], empty, groups = [], choices = [], more = [], onclose }: MenuContent & { onclose: () => void } = $props();
	let opened = $state<string | null>(null);
	// svelte-ignore state_referenced_locally
	const from = anchor;

	function place(menu: HTMLElement) {
		latest = anchor;
		menu.showPopover();
		const update = () => {
			const box = at ? new DOMRect(at.x, at.y, 0, 0) : anchor.getBoundingClientRect();
			const { offsetWidth: width, scrollHeight } = menu;
			const below = innerHeight - box.bottom - 16;
			const above = box.top - 16;
			const down = below >= Math.min(scrollHeight, 260) || below >= above;
			const room = Math.max(120, down ? below : above);
			menu.style.maxHeight = `${room}px`;
			menu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
			menu.style.top = down ? `${box.bottom + 6}px` : `${box.top - Math.min(scrollHeight, room) - 6}px`;
		};
		update();
		const observer = new ResizeObserver(update);
		for (const child of menu.children) observer.observe(child);
		menu.querySelector<HTMLElement>('[role^=menuitem]')?.focus({ preventScroll: true });
		return () => observer.disconnect();
	}

	/** The browser tells this a little later. If a click has opened the menu of something else by then, that one stays. */
	function ontoggle(this: HTMLElement, e: ToggleEvent) {
		if (e.newState === 'closed' && (this.isConnected || latest === from)) onclose();
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Tab') return onclose();
		const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		if (!step) return;
		e.preventDefault();
		const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role^=menuitem]')];
		const index = items.indexOf(document.activeElement as HTMLElement);
		items[(index + step + items.length) % items.length]?.focus();
	}

	function choose(item: MenuItem) {
		// First the focus, so that a dialog gives it back to what the menu was for.
		anchor.focus({ preventScroll: true });
		const { run } = item;
		onclose();
		run();
	}
</script>

{#snippet entry(item: MenuItem)}
	<button type="button" role="menuitem" class={{ code: item.code, danger: item.danger }} onclick={() => choose(item)}>{item.text}</button>
{/snippet}

<div
	class="menu"
	popover="auto"
	role="menu"
	tabindex="-1"
	aria-label={label}
	{@attach place}
	{onkeydown}
	{ontoggle}
>
	<div>
		<div class={{ buttons }}>{#each main as item, i (i)}{@render entry(item)}{:else}{#if empty}<p>{empty}</p>{/if}{/each}</div>
		{#each checks as check (check.text)}
			<button type="button" role="menuitemcheckbox" class="check" aria-checked={check.checked} onclick={() => check.change(!check.checked)}>
				<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><rect x="1" y="1" width="18" height="18" rx="5" /><path d="M5.500 10.500 8.500 13.500 14.500 7" /></svg>
				{check.text}
			</button>
		{/each}
		{#each groups as group (group.title)}
			<button type="button" role="menuitem" class="group" aria-expanded={opened === group.title} onclick={() => (opened = opened === group.title ? null : group.title)}>
				<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1 7 5 3 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
				{group.title}
			</button>
			{#if opened === group.title}{#each group.items as item, i (i)}{@render entry(item)}{/each}{/if}
		{/each}
		{#each choices as { title, options, current, choose } (title)}
			<div class="choice" role="group" aria-label={title}>
				<span>{title}</span>
				<div>
					{#each options as { value, text } (value)}<button type="button" role="menuitemradio" aria-checked={value === current} onclick={() => value !== current && choose(value)}>{text}</button>{/each}
				</div>
			</div>
		{/each}
		{#if more.length}
			<hr />
			{#each more as item, i (i)}{@render entry(item)}{/each}
		{/if}
	</div>
</div>

<style>
	.menu {
		position: fixed;
		inset: auto;
		min-width: 220px;
		max-width: min(420px, calc(100vw - 16px));
		margin: 0;
		padding: 6px 0;
		overflow: auto;
		border: 1px solid var(--strong);
		border-radius: 16px;
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-high);
	}
	button {
		display: block;
		width: 100%;
		min-height: 44px;
		padding: 8px 16px;
		border: 0;
		background: transparent;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	button:hover,
	button:focus-visible {
		background: var(--hover);
		outline-offset: -3px;
	}
	.buttons {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 8px 16px;
	}
	.buttons button {
		min-height: 42px;
		padding: 6px 14px;
		border: 1px solid var(--button-line);
		border-radius: 12px;
		background: var(--button);
		font-weight: 600;
	}
	.buttons button:is(:hover, :focus-visible) {
		background: var(--button-hover);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.check svg {
		flex: none;
		fill: none;
		stroke: var(--strong);
		stroke-width: 1.5;
	}
	.check path {
		stroke: none;
		stroke-width: 2.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.check[aria-checked='true'] rect {
		fill: var(--accent);
		stroke: var(--accent);
	}
	.check[aria-checked='true'] path {
		stroke: var(--on-accent);
	}
	.choice {
		padding: 8px 16px 10px;
	}
	.choice > span {
		color: var(--muted);
		font-size: 15px;
	}
	.choice > div {
		display: flex;
		margin-top: 6px;
		overflow: hidden;
		border: 1px solid var(--strong);
		border-radius: 12px;
	}
	.choice button {
		width: auto;
		min-height: 42px;
		padding: 6px 12px;
		flex: 1 1 auto;
		text-align: center;
	}
	.choice button + button {
		border-left: 1px solid var(--strong);
	}
	.choice button[aria-checked='true'] {
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
	}
	.code {
		font: 15px/1.4 var(--mono);
	}
	.danger {
		color: var(--error);
	}
	.group {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--muted);
		font-size: 15px;
	}
	.group svg {
		flex: none;
	}
	.group[aria-expanded='true'] svg {
		transform: rotate(90deg);
	}
	p {
		padding: 10px 16px;
		color: var(--muted);
		font-size: 15px;
	}
	hr {
		margin: 6px 0;
		border: 0;
		border-top: 1px solid var(--line);
	}
</style>
