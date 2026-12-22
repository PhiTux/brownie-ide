<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '../paraglide/messages';
	import { examples } from '../examples/index';
	import type { Project } from '../project/project';
	import { listProjects as localProjects, type Entry } from '../project/store';
	import { account } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import { createProject, listProjects, takeOver, type Folder, type ServerEntry } from '../account/projects';
	import Assignments from './Assignments.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import FolderDialog from './FolderDialog.svelte';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import Header from './Header.svelte';
	import ImportArea from './ImportArea.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import NameDialog from './NameDialog.svelte';
	import ProjectCard from './ProjectCard.svelte';

	let folders = $state.raw<Folder[]>([]);
	let projects = $state.raw<ServerEntry[] | null>(null);
	let here = $state.raw<Entry[]>([]);
	let problem = $state('');
	let busy = $state(false);
	/** The folder that is shown, or null for all projects. */
	let chosen = $state<string | null>(null);
	let closed = $state<string[]>([]);
	let search = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<
		| { kind: 'new' }
		| { kind: 'new-folder'; parent: string | null }
		| { kind: 'rename' | 'move' | 'delete'; entry: ServerEntry }
		| { kind: 'rename-folder' | 'move-folder' | 'delete-folder'; folder: Folder }
		| null
	>(null);
	const close = () => (dialog = null);
	let files: ImportArea;

	/** Does something on the server and shows what came of it. */
	async function run(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
		await refresh();
	}

	async function refresh() {
		try {
			({ folders, projects } = await listProjects());
			if (chosen && !folders.some((folder) => folder.id === chosen)) chosen = null;
		} catch (error) {
			problem = explain(error);
			await account.refresh(); // logged out meanwhile?
		}
	}
	void refresh();
	if (!sessionStorage.getItem('keep-here')) {
		localProjects().then(
			(list) => (here = list),
			() => {}
		);
	}

	interface Row {
		folder: Folder;
		depth: number;
		hasChildren: boolean;
	}
	const rows = $derived.by(() => {
		const result: Row[] = [];
		const add = (parent: string | null, depth: number) => {
			for (const folder of folders.filter((f) => f.parent === parent)) {
				const hasChildren = folders.some((f) => f.parent === folder.id);
				result.push({ folder, depth, hasChildren });
				if (!closed.includes(folder.id)) add(folder.id, depth + 1);
			}
		};
		add(null, 0);
		return result;
	});
	const nameOf = (id: string | null) => folders.find((folder) => folder.id === id)?.name;
	const parentOf = (id: string | null) => folders.find((folder) => folder.id === id)?.parent ?? null;
	/** Whether a project in this folder belongs to the other one, with all within it. */
	function isIn(folder: string | null, other: string | null): boolean {
		for (let id = folder; id; id = parentOf(id)) if (id === other) return true;
		return other === null;
	}
	const count = (folder: string | null) => (projects ?? []).filter((p) => isIn(p.folder, folder)).length;
	const shown = $derived.by(() => {
		const words = search.trim().toLowerCase();
		return (projects ?? []).filter((p) => isIn(p.folder, chosen) && p.name.toLowerCase().includes(words));
	});

	const open = (id: string) => goto(`#/s/${id}`);
	const create = (fill: (project: Project) => void) => createProject(fill, chosen);

	async function createAndOpen(fill: (project: Project) => void) {
		problem = '';
		try {
			await open(await create(fill));
		} catch (error) {
			problem = explain(error);
		}
	}

	async function takeAll() {
		busy = true;
		await run(async () => {
			for (const entry of here) {
				await takeOver(entry.id);
				here = here.filter((other) => other !== entry);
			}
		});
		busy = false;
	}

	const projectMenu = (entry: ServerEntry, anchor: HTMLElement) => {
		menu = {
			label: m.project_more({ name: entry.name }),
			anchor,
			main: [
				...(entry.kind === 'private' ? [{ text: m.action_rename(), run: () => (dialog = { kind: 'rename', entry }) }] : []),
				...(folders.length ? [{ text: m.folder_move(), run: () => (dialog = { kind: 'move', entry }) }] : []),
				...(entry.kind === 'private' ? [{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete', entry }) }] : [])
			],
			empty: m.folder_none()
		};
	};
	const folderMenu = (folder: Folder, anchor: HTMLElement) => {
		menu = {
			label: m.folder_more({ name: folder.name }),
			anchor,
			main: [
				{ text: m.folder_new_inside(), run: () => (dialog = { kind: 'new-folder', parent: folder.id }) },
				{ text: m.action_rename(), run: () => (dialog = { kind: 'rename-folder', folder }) },
				{ text: m.folder_move(), run: () => (dialog = { kind: 'move-folder', folder }) },
				{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete-folder', folder }) }
			]
		};
	};
</script>

<svelte:head><title>{m.nav_my_projects()} – BROWNIE</title></svelte:head>
<ImportArea bind:this={files} {create} onopen={open} onproblem={(text) => ((problem = text), void refresh())} />
<Header />

<main>
	<nav aria-label={m.folder_title()}>
		<button type="button" class={['all', { chosen: chosen === null }]} aria-current={chosen === null ? 'true' : undefined} onclick={() => (chosen = null)}>
			<span>{m.folder_all()}</span><span class="count">{count(null)}</span>
		</button>
		{#each rows as { folder, depth, hasChildren } (folder.id)}
			{const isOpen = $derived(!closed.includes(folder.id))}
			<div class={['row', { chosen: chosen === folder.id }]} style:padding-left="{depth * 18}px">
				{#if hasChildren}
					<button
						type="button"
						class="fold"
						aria-expanded={isOpen}
						aria-label={m.folder_fold({ name: folder.name })}
						onclick={() => {
							if (isOpen && chosen !== folder.id && isIn(chosen, folder.id) && chosen) chosen = folder.id;
							closed = isOpen ? [...closed, folder.id] : closed.filter((id) => id !== folder.id);
						}}
					>
						<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class={{ open: isOpen }}><path d="M4 2 8 6 4 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
					</button>
				{:else}<span class="fold"></span>{/if}
				<button type="button" class="folder" aria-current={chosen === folder.id ? 'true' : undefined} onclick={() => (chosen = folder.id)}>
					<FolderIcon /><span>{folder.name}</span><span class="count">{count(folder.id)}</span>
				</button>
				<button type="button" class="fold" aria-label={m.folder_more({ name: folder.name })} aria-haspopup="menu" onclick={(e) => folderMenu(folder, e.currentTarget)}><More /></button>
			</div>
		{/each}
		<button type="button" class="button plain new" onclick={() => (dialog = { kind: 'new-folder', parent: chosen })}>{m.folder_new()}</button>
	</nav>

	<div class="content">
		{#if account.user?.role === 'student'}<Assignments />{/if}
		{#if here.length}
			<section class="note">
				<p>{m.takeover_text({ count: here.length, names: here.map((entry) => entry.name).join(', ') })}</p>
				<button type="button" class="button primary" disabled={busy} onclick={takeAll}>{m.takeover_action()}</button>
				<button
					type="button"
					class="button plain"
					disabled={busy}
					onclick={() => {
						sessionStorage.setItem('keep-here', 'yes');
						here = [];
					}}>{m.takeover_later()}</button
				>
			</section>
		{/if}
		<section>
			<div class="page-head">
				<div>
					{#if parentOf(chosen)}<p class="muted">{nameOf(parentOf(chosen))}</p>{/if}
					<h1>{chosen ? nameOf(chosen) : m.folder_all()}</h1>
				</div>
				<div class="actions">
					<input class="input" type="search" placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
					<button type="button" class="button" onclick={() => files.pick()}>{m.home_open()}</button>
					<button type="button" class="button primary" onclick={() => (dialog = { kind: 'new' })}>{m.home_new()}</button>
				</div>
			</div>
			<p class="muted">{account.isTeacher ? m.home_private_teacher() : m.home_private()}</p>
			{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
			{#if projects}
				<ul>
					{#each shown as entry (entry.id)}
						<ProjectCard href="#/s/{entry.id}" name={entry.name} changed={entry.changed} summary={entry.summary} folder={entry.folder !== chosen ? nameOf(entry.folder) : undefined} onmenu={(anchor) => projectMenu(entry, anchor)} />
					{/each}
				</ul>
				{#if !shown.length}<p>{search ? m.home_nothing_found() : m.home_empty()}</p>{/if}
			{/if}
		</section>
		{#if projects && !projects.length}
			<section>
				<h2>{m.home_examples()}</h2>
				<div class="actions">
					{#each examples as example (example.name)}
						<button type="button" class="button" title={example.text()} onclick={() => createAndOpen((project) => project.fill(example.content, example.name()))}>{example.name()}</button>
					{/each}
				</div>
			</section>
		{/if}
	</div>
</main>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NameDialog title={m.home_new()} current={m.project_untitled()} action={m.project_create()} ondone={(name) => createAndOpen((project) => (project.name = name))} onclose={close} />
{:else if dialog?.kind === 'rename'}
	{const { entry } = $derived(dialog)}
	<NameDialog title={m.project_rename()} current={entry.name} action={m.action_rename()} ondone={(name) => run(() => api('PUT', `projects/${entry.id}/name`, { name }))} onclose={close} />
{:else if dialog?.kind === 'delete'}
	{const { entry } = $derived(dialog)}
	<ConfirmDialog title={m.project_delete()} text={m.project_delete_account({ name: entry.name })} onconfirm={() => run(() => api('DELETE', `projects/${entry.id}`))} onclose={close} />
{:else if dialog?.kind === 'move'}
	{const { entry } = $derived(dialog)}
	<FolderDialog {folders} current={entry.folder} ondone={(folder) => run(() => api('PUT', `projects/${entry.id}/folder`, { folder }))} onclose={close} />
{:else if dialog?.kind === 'new-folder'}
	{const { parent } = $derived(dialog)}
	<NameDialog title={m.folder_new()} label={m.folder_name()} current="" action={m.project_create()} ondone={(name) => run(() => api('POST', 'folders', { name, parent }))} onclose={close} />
{:else if dialog?.kind === 'rename-folder'}
	{const { folder } = $derived(dialog)}
	<NameDialog title={m.folder_rename()} label={m.folder_name()} current={folder.name} action={m.action_rename()} ondone={(name) => run(() => api('PATCH', `folders/${folder.id}`, { name }))} onclose={close} />
{:else if dialog?.kind === 'move-folder'}
	{const { folder } = $derived(dialog)}
	<FolderDialog folders={folders.filter((other) => !isIn(other.id, folder.id))} current={folder.parent} ondone={(parent) => run(() => api('PATCH', `folders/${folder.id}`, { move: true, parent }))} onclose={close} />
{:else if dialog?.kind === 'delete-folder'}
	{const { folder } = $derived(dialog)}
	<ConfirmDialog title={m.folder_delete()} text={m.folder_delete_text({ name: folder.name })} onconfirm={() => run(() => api('DELETE', `folders/${folder.id}`))} onclose={close} />
{/if}

<style>
	main {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 32px;
		max-width: 1400px;
		margin: 0 auto;
		padding: 28px 32px 56px;
	}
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
		align-self: flex-start;
		color: var(--accent);
	}
	.content {
		display: flex;
		flex: 999 1 560px;
		min-width: 0;
		flex-direction: column;
		gap: 32px;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.note {
		flex-flow: row wrap;
		align-items: center;
		gap: 10px 16px;
		padding: 16px 20px;
		border-radius: 16px;
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	.note p {
		flex: 1 1 380px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	h1 {
		font-size: 28px;
		letter-spacing: -0.01em;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 1fr));
		gap: 20px;
		margin: 0;
		padding: 0;
	}
	@media (max-width: 600px) {
		main {
			padding: 18px 18px 40px;
		}
	}
</style>
