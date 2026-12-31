<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '../paraglide/messages';
	import { examples } from '../examples/index';
	import type { Project } from '../project/project';
	import { account } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import { createProject, listProjects, type Folder, type ServerEntry } from '../account/projects';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import FolderDialog from './FolderDialog.svelte';
	import FolderPath from './FolderPath.svelte';
	import FolderTree, { isIn, stillThere } from './FolderTree.svelte';
	import Header from './Header.svelte';
	import ImportArea from './ImportArea.svelte';
	import ListOptions, { inOrder } from './ListOptions.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import NewProjectDialog from './NewProjectDialog.svelte';
	import LanguageLabel from './LanguageLabel.svelte';
	import NameDialog from './NameDialog.svelte';
	import PickProjectDialog from './PickProjectDialog.svelte';
	import ProjectCard from './ProjectCard.svelte';
	import SolutionDialog from './SolutionDialog.svelte';
	import TakeOver from './TakeOver.svelte';
	import TaskFlow from './TaskFlow.svelte';
	import { noFill } from './noFill';

	let folders = $state.raw<Folder[]>([]);
	let projects = $state.raw<ServerEntry[] | null>(null);
	let problem = $state('');
	/** The folder that is shown, NO_FOLDER, or null for all projects. */
	let chosen = $state(account.folder);
	$effect(() => account.chooseFolder(chosen));
	let search = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<
		| { kind: 'new' }
		| { kind: 'rename' | 'move' | 'delete' | 'assign' | 'solution' | 'become-solution' | 'detach'; entry: ServerEntry }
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
			chosen = stillThere(folders, projects.map((p) => p.folder), chosen);
		} catch (error) {
			problem = explain(error);
			await account.refresh(); // logged out meanwhile?
		}
	}
	void refresh();
	const nameOf = (id: string | null) => folders.find((folder) => folder.id === id)?.name;
	const shown = $derived.by(() => {
		const words = search.trim().toLowerCase();
		return inOrder(
			(projects ?? []).filter((p) => isIn(folders, p.folder, chosen) && p.name.toLowerCase().includes(words)),
			account.sort,
			(p) => p.name
		);
	});

	const open = (id: string) => goto(`#/s/${id}`);
	const create = (fill: (project: Project) => void) => createProject(fill, chosen || null);

	async function createAndOpen(fill: (project: Project) => void) {
		problem = '';
		try {
			await open(await create(fill));
		} catch (error) {
			problem = explain(error);
		}
	}

	/** Whether it can become the solution of another project. */
	const mayBecome = (entry: ServerEntry) => !!entry.task && !entry.solution;
	/** Projects that have no solution yet. */
	const targets = (entry: ServerEntry) => (projects ?? []).filter((other) => other.task && !other.solution && other !== entry);

	const projectMenu = (entry: ServerEntry, anchor: HTMLElement) => {
		menu = {
			label: m.project_more({ name: entry.name }),
			anchor,
			main: [
				...(entry.task
					? [
							{ text: m.task_make(), run: () => (dialog = { kind: 'assign', entry }) },
							entry.solution ? { text: m.solution_open(), run: () => void open(entry.solution!) } : { text: m.solution_new_menu(), run: () => (dialog = { kind: 'solution', entry }) },
							...(entry.solution ? [{ text: m.solution_detach(), run: () => (dialog = { kind: 'detach', entry }) }] : []),
							...(mayBecome(entry) && targets(entry).length ? [{ text: m.solution_become(), run: () => (dialog = { kind: 'become-solution', entry }) }] : [])
						]
					: []),
				...(entry.kind === 'private' ? [{ text: m.action_rename(), run: () => (dialog = { kind: 'rename', entry }) }] : []),
				...(folders.length ? [{ text: m.folder_move(), run: () => (dialog = { kind: 'move', entry }) }] : []),
				...(entry.kind === 'private' ? [{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete', entry }) }] : [])
			],
			empty: m.folder_none()
		};
	};
</script>

<svelte:head><title>{m.nav_my_projects()} – Brownie</title></svelte:head>
<ImportArea bind:this={files} {create} onopen={open} onproblem={(text) => ((problem = text), void refresh())} />
<Header />

<main>
	<FolderTree
		{folders}
		contents={(projects ?? []).map((p) => p.folder)}
		bind:chosen
		all={m.folder_all()}
		deleteText={(name) => m.folder_delete_text({ name })}
		change={(method, folder, body) => void run(() => api(method, `folders${folder}`, body))}
		onmove={(id, folder) => void run(() => api('PUT', `projects/${id}/folder`, { folder }))}
	/>

	<div class="content">
		<TakeOver ondone={refresh} />
		<section>
			<div class="page-head">
				<FolderPath {folders} bind:chosen all={m.folder_all()} />
				<div class="actions">
					<input class="input" type="search" {...noFill} placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
					<button type="button" class="button" onclick={() => files.pick()}>{m.home_open()}</button>
					<button type="button" class="button primary" onclick={() => (dialog = { kind: 'new' })}>{m.home_new()}</button>
				</div>
			</div>
			<div class="page-head">
				<p class="muted">{account.isTeacher ? m.home_private_teacher() : m.home_private()}</p>
				<ListOptions order="sort" />
			</div>
			{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
			{#if projects}
				<ul class={account.view}>
					{#each shown as entry (entry.id)}
						<ProjectCard id={entry.id} href="#/s/{entry.id}" name={entry.name} changed={entry.changed} created={account.sort === 'created' ? entry.created : undefined} row={account.view === 'rows'} summary={entry.summary} folder={entry.folder !== chosen ? nameOf(entry.folder) : undefined} courses={entry.courses} solution={entry.solution} onmenu={(anchor) => projectMenu(entry, anchor)} />
					{/each}
				</ul>
				{#if !shown.length}<p>{search ? m.home_nothing_found() : m.home_empty()} {#if !search && account.user?.role === 'student'}<a href="#/">{m.home_empty_tasks({ courses: m.nav_courses() })}</a>{/if}</p>{/if}
			{/if}
		</section>
		{#if projects && !projects.length}
			<section>
				<h2>{m.home_examples()}</h2>
				<div class="actions">
					{#each examples as example (example.name)}
						<button type="button" class="button" title={example.text()} onclick={() => createAndOpen((project) => project.fill(example.content, example.name()))}>{example.name()} <LanguageLabel language={example.content.language} /></button>
					{/each}
				</div>
			</section>
		{/if}
	</div>
</main>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NewProjectDialog create={createAndOpen} onclose={close} />
{:else if dialog?.kind === 'rename'}
	{const { entry } = $derived(dialog)}
	<NameDialog title={m.project_rename()} current={entry.name} action={m.action_rename()} ondone={(name) => run(() => api('PUT', `projects/${entry.id}/name`, { name }))} onclose={close} />
{:else if dialog?.kind === 'delete'}
	{const { entry } = $derived(dialog)}
	<ConfirmDialog title={m.project_delete()} text={entry.courses.length ? m.project_delete_task({ name: entry.name, courses: entry.courses.join(', ') }) : entry.solution ? m.project_delete_solution({ name: entry.name }) : m.project_delete_account({ name: entry.name })} onconfirm={() => run(() => api('DELETE', `projects/${entry.id}`))} onclose={close} />
{:else if dialog?.kind === 'move'}
	{const { entry } = $derived(dialog)}
	<FolderDialog {folders} current={entry.folder} ondone={(folder) => run(() => api('PUT', `projects/${entry.id}/folder`, { folder }))} onclose={close} />
{:else if dialog?.kind === 'assign'}
	<TaskFlow mode="assign" task={dialog.entry.task!} ondone={() => void goto('#/tasks')} onclose={close} />
{:else if dialog?.kind === 'solution'}
	<SolutionDialog task={dialog.entry.task!} name={dialog.entry.name} candidates={(projects ?? []).filter((other) => other !== (dialog as { entry: ServerEntry }).entry && mayBecome(other))} ondone={open} onclose={close} />
{:else if dialog?.kind === 'become-solution'}
	{const { entry } = $derived(dialog)}
	<PickProjectDialog
		title={m.solution_become()}
		text={m.solution_become_text({ name: entry.name })}
		action={m.solution_become_action()}
		projects={targets(entry)}
		{folders}
		ondone={(target) => run(() => api('POST', `tasks/${target.task}/solution`, { project: entry.id }))}
		onclose={close}
	/>
{:else if dialog?.kind === 'detach'}
	{const { entry } = $derived(dialog)}
	<ConfirmDialog title={m.solution_detach()} text={m.solution_detach_text({ name: entry.name })} action={m.solution_detach_action()} onconfirm={() => run(() => api('DELETE', `tasks/${entry.task}/solution`))} onclose={close} />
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
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 1fr));
		gap: 20px;
		margin: 0;
		padding: 0;
	}
	ul.rows {
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	@media (max-width: 600px) {
		main {
			padding: 18px 18px 40px;
		}
	}
</style>
