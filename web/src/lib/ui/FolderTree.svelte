<script lang="ts" module>
	/** Chosen instead of a folder: what is in none. */
	export const NO_FOLDER = '';

	/** What is chosen, or null for all if that is no longer there. */
	export function stillThere(folders: Folder[], contents: (string | null)[], chosen: string | null): string | null {
		const there = chosen === NO_FOLDER ? folders.length > 0 && contents.includes(null) : folders.some((folder) => folder.id === chosen);
		return there ? chosen : null;
	}

	/** Whether what is in a folder belongs to the other one, with all within it. */
	export function isIn(folders: Folder[], folder: string | null, other: string | null): boolean {
		if (other === NO_FOLDER) return folder === null;
		for (let id = folder; id; id = folders.find((f) => f.id === id)?.parent ?? null) if (id === other) return true;
		return other === null;
	}
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder } from '../account/projects';
	import { byName } from '../account/teaching';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import { target } from './move';
	import NameDialog from './NameDialog.svelte';
	import FolderDialog from './FolderDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';

	interface Props {
		folders: Folder[];
		/** The folder of each project or task. */
		contents: (string | null)[];
		/** The folder that is shown, NO_FOLDER for what is in none, or null for all. */
		chosen: string | null;
		all: string;
		deleteText: (name: string) => string;
		/** Changes something on the server. Without it, the folders can only be looked at. */
		change?: (method: 'POST' | 'PATCH' | 'DELETE', folder: string, body?: object) => void;
		/** Something was dragged into a folder, or out of all. */
		onmove?: (id: string, folder: string | null) => void;
	}
	let { folders, contents, chosen = $bindable(), all, deleteText, change, onmove }: Props = $props();
	/** Over which folder something is dragged. All and NO_FOLDER take it out of its folder. */
	let over = $state<string | null>(null);
	const takes = (folder: string, into: string | null = folder) =>
		!!onmove &&
		target({
			drop: (id) => onmove(id, into),
			over: (is) => {
				if (is) over = folder;
				else if (over === folder) over = null;
			}
		});
	let closed = $state<string[]>([]);
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new'; parent: string | null } | { kind: 'rename' | 'move' | 'delete'; folder: Folder } | null>(null);
	const close = () => (dialog = null);

	interface Row {
		folder: Folder;
		depth: number;
		hasChildren: boolean;
	}
	const rows = $derived.by(() => {
		const result: Row[] = [];
		const add = (parent: string | null, depth: number) => {
			for (const folder of folders.filter((f) => f.parent === parent).sort((a, b) => byName(a.name, b.name))) {
				const hasChildren = folders.some((f) => f.parent === folder.id);
				result.push({ folder, depth, hasChildren });
				if (!closed.includes(folder.id)) add(folder.id, depth + 1);
			}
		};
		add(null, 0);
		return result;
	});
	const count = (folder: string | null) => contents.filter((place) => isIn(folders, place, folder)).length;

	const openMenu = (folder: Folder, anchor: HTMLElement) => {
		menu = {
			label: m.folder_more({ name: folder.name }),
			anchor,
			main: [
				{ text: m.folder_new_inside(), run: () => (dialog = { kind: 'new', parent: folder.id }) },
				{ text: m.action_rename(), run: () => (dialog = { kind: 'rename', folder }) },
				{ text: m.folder_move(), run: () => (dialog = { kind: 'move', folder }) },
				{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete', folder }) }
			]
		};
	};
</script>

<nav aria-label={m.folder_title()}>
	<button type="button" class={['all', { chosen: chosen === null, over: over === 'all' }]} {@attach takes('all', null)} aria-current={chosen === null ? 'true' : undefined} onclick={() => (chosen = null)}>
		<span>{all}</span><span class="count">{count(null)}</span>
	</button>
	{#if folders.length && contents.includes(null)}
		<button type="button" class={['all', 'none', { chosen: chosen === NO_FOLDER, over: over === NO_FOLDER }]} {@attach takes(NO_FOLDER, null)} aria-current={chosen === NO_FOLDER ? 'true' : undefined} onclick={() => (chosen = NO_FOLDER)}>
			<span>{m.folder_top()}</span><span class="count">{count(NO_FOLDER)}</span>
		</button>
	{/if}
	{#each rows as { folder, depth, hasChildren } (folder.id)}
		{const isOpen = $derived(!closed.includes(folder.id))}
		<div class={['row', { chosen: chosen === folder.id, over: over === folder.id }]} {@attach takes(folder.id)} style:padding-left="{depth * 18}px">
			{#if hasChildren}
				<button
					type="button"
					class="fold"
					aria-expanded={isOpen}
					aria-label={m.folder_fold({ name: folder.name })}
					onclick={() => {
						if (isOpen && chosen && isIn(folders, chosen, folder.id)) chosen = folder.id;
						closed = isOpen ? [...closed, folder.id] : closed.filter((id) => id !== folder.id);
					}}
				>
					<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class={{ open: isOpen }}><path d="M4 2 8 6 4 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
				</button>
			{:else}<span class="fold"></span>{/if}
			<button type="button" class="folder" aria-current={chosen === folder.id ? 'true' : undefined} onclick={() => (chosen = folder.id)}>
				<FolderIcon /><span>{folder.name}</span><span class="count">{count(folder.id)}</span>
			</button>
			{#if change}<button type="button" class="fold" aria-label={m.folder_more({ name: folder.name })} aria-haspopup="menu" onclick={(e) => openMenu(folder, e.currentTarget)}><More /></button>{/if}
		</div>
	{/each}
	{#if change}<button type="button" class="button plain new" onclick={() => (dialog = { kind: 'new', parent: chosen || null })}>{m.folder_new()}</button>{/if}
</nav>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if change && dialog?.kind === 'new'}
	{const { parent } = $derived(dialog)}
	<NameDialog title={m.folder_new()} label={m.folder_name()} current="" action={m.project_create()} ondone={(name) => change('POST', '', { name, parent })} onclose={close} />
{:else if change && dialog?.kind === 'rename'}
	{const { folder } = $derived(dialog)}
	<NameDialog title={m.folder_rename()} label={m.folder_name()} current={folder.name} action={m.action_rename()} ondone={(name) => change('PATCH', `/${folder.id}`, { name })} onclose={close} />
{:else if change && dialog?.kind === 'move'}
	{const { folder } = $derived(dialog)}
	<FolderDialog folders={folders.filter((other) => !isIn(folders, other.id, folder.id))} current={folder.parent} ondone={(parent) => change('PATCH', `/${folder.id}`, { move: true, parent })} onclose={close} />
{:else if change && dialog?.kind === 'delete'}
	{const { folder } = $derived(dialog)}
	<ConfirmDialog title={m.folder_delete()} text={deleteText(folder.name)} onconfirm={() => change('DELETE', `/${folder.id}`)} onclose={close} />
{/if}

<style>
	nav {
		display: flex;
		flex: 1 1 260px;
		min-width: 0;
		padding: 10px;
		flex-direction: column;
		gap: 2px;
		border-radius: 20px;
		background: var(--surface);
	}
	nav button {
		border: 0;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	.all,
	.folder {
		display: flex;
		min-width: 0;
		min-height: 44px;
		flex: 1;
		align-items: center;
		gap: 10px;
		padding: 0 6px 0 2px;
		font-weight: 500;
	}
	.all {
		padding: 0 14px 0 12px;
		border-radius: 12px;
	}
	.all > span:first-child,
	.folder > span:not(.count) {
		flex: 1;
		overflow-wrap: anywhere;
	}
	.none > span:first-child {
		font-style: italic;
	}
	.chosen {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	.all.chosen,
	.chosen .folder {
		font-weight: 700;
	}
	.row {
		display: flex;
		align-items: center;
		border-radius: 12px;
	}
	.row:not(.chosen):hover,
	.all:not(.chosen):hover {
		background: var(--hover);
	}
	.over {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	.count {
		color: var(--muted);
		font-size: 15px;
		font-weight: 400;
	}
	.fold {
		display: inline-flex;
		width: 34px;
		height: 44px;
		flex: none;
		align-items: center;
		justify-content: center;
		padding: 0;
	}
	.fold svg.open {
		transform: rotate(90deg);
	}
	nav .new {
		margin-top: 10px;
		align-self: flex-start;
		color: var(--accent);
	}
</style>
