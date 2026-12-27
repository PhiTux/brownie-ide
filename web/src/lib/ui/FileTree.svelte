<script lang="ts">
	import { m } from '../paraglide/messages';
	import { contextMenu } from './contextMenu';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';

	interface Props {
		paths: string[];
		active: string | null;
		/** The one that runs. */
		running: string | null;
		choose: (path: string) => void;
		openMenu: (path: string, anchor: HTMLElement) => void;
	}
	let { paths, active, running, choose, openMenu }: Props = $props();

	/** What the user has opened or closed. */
	let toggled = $state.raw<Map<string, boolean>>(new Map());
	const isOpen = (directory: string) => toggled.get(directory) ?? !!active?.startsWith(directory);
	const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

	/** The names in a directory, "" or with a slash at the end. */
	function inside(directory: string): { directories: string[]; files: string[] } {
		const names = paths.filter((path) => path.startsWith(directory)).map((path) => path.slice(directory.length));
		const code = (name: string) => (name.endsWith('.py') ? 0 : 1);
		return {
			directories: [...new Set(names.filter((name) => name.includes('/')).map((name) => name.slice(0, name.indexOf('/') + 1)))].sort(byName),
			files: names.filter((name) => !name.includes('/')).sort((a, b) => code(a) - code(b) || byName(a, b))
		};
	}
	const sort = (name: string) => (name.endsWith('.py') ? 'code' : /\.(png|jpe?g|gif|bmp|webp|svg|ico)$/i.test(name) ? 'picture' : /\.(wav|mp3|ogg)$/i.test(name) ? 'sound' : 'text');
	const icons = {
		code: 'M9.500 7 6 10.500 9.500 14M14.500 7 18 10.500 14.500 14',
		picture: 'M4 4h16v14H4zM4 15l5-5 4 4 2.500-2.500L20 16M15.500 8h.01',
		sound: 'M9 17V5l9-2v12M9 17a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM18 15a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z',
		text: 'M6 3h8l5 5v11H6zM14 3v5h5M9 12h7M9 15.500h7'
	};
</script>

{#snippet level(directory: string)}
	{const { directories, files } = $derived(inside(directory))}
	<ul>
		{#each files as name (name)}
			{const path = $derived(directory + name)}
			<li class="file" {@attach contextMenu((anchor) => openMenu(path, anchor))}>
				<button type="button" class={['open', sort(name)]} aria-current={active === path ? 'true' : undefined} title={path} onclick={() => choose(path)}>
					<svg width="20" height="20" viewBox="0 0 24 21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={icons[sort(name)]} /></svg>
					<span class="name">{name}</span>{#if running === path}<span class="running" title={m.runtime_running()}></span>{/if}
				</button>
				<button type="button" class="more" aria-label={m.file_menu({ name: path })} aria-haspopup="menu" onclick={(e) => openMenu(path, e.currentTarget)}><More /></button>
			</li>
		{/each}
		{#each directories as name (name)}
			{const path = $derived(directory + name)}
			{const open = $derived(isOpen(path))}
			<li>
				<button type="button" class="open" aria-expanded={open} onclick={() => (toggled = new Map(toggled).set(path, !open))}>
					<FolderIcon /><span class="name">{name.slice(0, -1)}</span>
					<svg class={['arrow', { turned: open }]} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2 8 6 4 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
				</button>
				{#if open}{@render level(path)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<nav class="card" aria-label={m.editor_files()}>
	{@render level('')}
	{#if !paths.length}<p>{m.python_no_files()}</p>{/if}
</nav>

<style>
	nav {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 8px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul ul {
		margin-left: 18px;
		padding-left: 4px;
		border-left: 1px solid var(--line);
	}
	.file {
		position: relative;
		display: flex;
		align-items: center;
	}
	button {
		border: 0;
		border-radius: 10px;
		background: transparent;
		cursor: pointer;
	}
	.open {
		display: flex;
		width: 100%;
		min-height: 38px;
		align-items: center;
		gap: 9px;
		padding: 4px 10px;
		text-align: left;
	}
	.file .open {
		padding-right: 40px;
	}
	.open svg {
		flex: none;
		color: var(--muted);
	}
	.code svg {
		color: var(--accent);
	}
	.name {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	button:hover {
		background: var(--hover);
	}
	.open[aria-current] {
		background: var(--selection);
		font-weight: 700;
	}
	.running {
		width: 10px;
		height: 10px;
		flex: none;
		border-radius: 50%;
		background: var(--ok);
	}
	.more {
		position: absolute;
		right: 2px;
		display: inline-flex;
		width: 36px;
		height: 34px;
		align-items: center;
		justify-content: center;
		color: var(--muted);
		opacity: 0;
	}
	.file:hover .more,
	.more:focus-visible,
	.open[aria-current] + .more {
		opacity: 1;
	}
	@media (hover: none) {
		.more {
			opacity: 1;
		}
	}
	.turned {
		rotate: 90deg;
	}
	p {
		padding: 10px;
		color: var(--muted);
	}
</style>
