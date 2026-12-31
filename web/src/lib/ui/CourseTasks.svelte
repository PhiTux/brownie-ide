<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { createProject, listProjects, type Folder, type ServerEntry } from '../account/projects';
	import { sharing } from '../account/sharing.svelte';
	import { openCopy, schoolYear, titleOf, type Course, type CourseTask, type OwnProject } from '../account/teaching';
	import { account } from '../account/user.svelte';
	import type { Project } from '../project/project';
	import BeginDialog from './BeginDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import CourseDialog from './CourseDialog.svelte';
	import DeleteTaskDialog from './DeleteTaskDialog.svelte';
	import { dayOf, momentOf, shortMomentOf } from './dates';
	import FolderDialog from './FolderDialog.svelte';
	import FolderPath from './FolderPath.svelte';
	import FolderTree, { isIn, NO_FOLDER, stillThere } from './FolderTree.svelte';
	import Header from './Header.svelte';
	import ImportArea from './ImportArea.svelte';
	import KeepDialog from './KeepDialog.svelte';
	import LanguageLabel from './LanguageLabel.svelte';
	import FolderIcon from './icons/Folder.svelte';
	import More from './icons/More.svelte';
	import ListOptions, { inOrder } from './ListOptions.svelte';
	import Markdown from './Markdown.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import { movable } from './move';
	import NameDialog from './NameDialog.svelte';
	import NewProjectDialog from './NewProjectDialog.svelte';
	import NoDrop from './NoDrop.svelte';
	import PickProjectDialog from './PickProjectDialog.svelte';
	import TakeOver from './TakeOver.svelte';
	import TaskFiles from './TaskFiles.svelte';
	import TaskFlow from './TaskFlow.svelte';
	import { noFill } from './noFill';

	/** The tasks of one course, for its teachers and its students. */
	const teaching = account.isTeacher;
	let courses = $state.raw<Course[] | null>(null);
	let id = $state('');
	const course = $derived(courses?.find((c) => c.id === id));
	const joinText = $derived(courses?.length ? m.course_join_more() : m.course_join());
	let folders = $state.raw<Folder[]>([]);
	let tasks = $state.raw<CourseTask[] | null>(null);
	/** What the student has begun here without a task. */
	let own = $state.raw<OwnProject[]>([]);
	const all = $derived([...(tasks ?? []), ...own]);
	let chosen = $state<string | null>(null);
	let search = $state('');
	let problem = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<
		{ kind: 'join' | 'new' | 'course' } | { kind: 'own-rename' | 'own-move' | 'own-delete'; project: OwnProject } | { kind: 'pick'; folders: Folder[]; projects: ServerEntry[] } | { kind: 'assign'; task: string } | { kind: 'time' | 'release' | 'publish' | 'move' | 'withdraw' | 'remove' | 'restart' | 'keep' | 'begin'; entry: CourseTask } | null
	>(null);
	const close = () => (dialog = null);
	let files = $state<ImportArea>();
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 20_000);
		return () => clearInterval(timer);
	});

	async function loadCourses() {
		try {
			courses = (await api<Course[]>('GET', 'courses')).filter((c) => !teaching || c.mine);
			const known = (id: string | null) => courses!.find((c) => c.id === id)?.id;
			if (!known(id)) show(known(account.course) ?? courses[0]?.id ?? '');
		} catch (error) {
			problem = explain(error);
			await account.refresh(); // logged out meanwhile?
		}
	}
	void loadCourses();
	$effect(() => {
		if (id) account.chooseCourse(id, chosen);
	});

	function show(course: string) {
		id = course;
		chosen = course === account.course ? account.taskFolder : null;
		tasks = null;
		own = [];
		folders = [];
		if (!course) return;
		void refresh();
	}

	async function refresh() {
		const of = id;
		if (!of) return;
		try {
			const answer = await api<{ folders: Folder[]; tasks: CourseTask[]; own: OwnProject[] }>('GET', `courses/${of}/tasks`);
			if (of !== id) return;
			folders = answer.folders;
			tasks = answer.tasks;
			own = answer.own;
			chosen = stillThere(folders, all.map((t) => t.folder), chosen);
		} catch (error) {
			if (of === id) problem = explain(error);
		}
	}
	// Something new in the course, or an invitation of somebody else.
	$effect(() => sharing.listen(refresh));

	const nameOf = (folder: string | null) => folders.find((f) => f.id === folder)?.name;
	const running = $derived((tasks ?? []).filter((t) => t.published && t.due && t.due > now).sort((a, b) => a.due! - b.due!));
	/** What was opened last, but only where all tasks are shown. */
	const recent = $derived(chosen !== null ? [] : all.filter((t) => t.opened && !running.some((r) => r === t)).sort((a, b) => b.opened - a.opened).slice(0, 3));
	const rest = <T extends CourseTask | OwnProject>(some: T[]) =>
		inOrder(
			some.filter((t) => isIn(folders, t.folder, chosen) && !running.some((r) => r === t) && !recent.includes(t)),
			account.taskSort,
			(t) => t.title
		);
	const others = $derived(rest(tasks ?? []));
	const row = $derived(account.view === 'rows');
	/** Those that are running are always there, also when they are in another folder. */
	const groups = $derived(
		(
			[
				{ id: 'running', title: m.tasks_running(), list: running },
				{ id: 'recent', title: m.tasks_recent(), list: recent },
				{ id: 'others', title: chosen === NO_FOLDER ? m.folder_top() : chosen ? m.tasks_in_folder() : m.tasks_others(), list: others },
				{ id: 'own', title: m.own_projects(), list: rest(own) }
			] as { id: string; title: string; list: (CourseTask | OwnProject)[] }[]
		)
			.map((group) => ({ ...group, list: group.list.filter((t) => t.title.toLowerCase().includes(search.trim().toLowerCase())) }))
			.filter((group) => group.list.length)
	);
	/** Of the chosen folder, there may be nothing below those that are running. */
	const empty = $derived(search ? !groups.length : !all.some((t) => isIn(folders, t.folder, chosen)));

	async function run(what: () => Promise<unknown>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
		await refresh();
	}
	const move = (project: string, folder: string | null) => run(() => api('PUT', `courses/${id}/projects/${project}`, { folder }));
	/** A task for teachers, a project of their own for students. */
	const create = (fill: (project: Project) => void, folder: string | null = chosen || null) => createProject(fill, folder, id);
	const openProject = (project: string) => goto(`#/s/${project}`);
	async function begin(fill: (project: Project) => void, folder: string | null) {
		problem = '';
		try {
			await openProject(await create(fill, folder));
		} catch (error) {
			problem = explain(error);
		}
	}
	const openNewMenu = (anchor: HTMLElement) => {
		menu = {
			label: m.task_new(),
			anchor,
			main: [
				{ text: m.task_new_empty(), run: () => (dialog = { kind: 'new' }) },
				{ text: m.task_new_import(), run: () => files?.pick() },
				{ text: m.task_new_project(), run: () => void pick() }
			]
		};
	};
	const openOwnMenu = (project: OwnProject, anchor: HTMLElement) => {
		menu = {
			label: m.project_more({ name: project.title }),
			anchor,
			main: [
				{ text: m.action_rename(), run: () => (dialog = { kind: 'own-rename', project }) },
				...(folders.length ? [{ text: m.folder_move(), run: () => (dialog = { kind: 'own-move', project }) }] : []),
				{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'own-delete', project }) }
			]
		};
	};
	const set = (entry: CourseTask, change: object) => run(() => api('PUT', `tasks/${entry.task}/courses/${id}`, change));

	const join = (code: string) =>
		run(async () => {
			const before = courses ?? [];
			await api('POST', 'join', { code });
			await loadCourses();
			const joined = courses?.find((c) => !before.some((had) => had.id === c.id));
			if (joined) show(joined.id);
		});

	async function open(task: string, shared?: string) {
		problem = '';
		try {
			await openCopy(task, shared);
		} catch (error) {
			problem = explain(error);
		}
	}

	async function newCourse(name: string, year: string) {
		const { id } = await api<{ id: string }>('POST', 'courses', { name, year });
		await goto(`#/courses/${id}`);
	}

	async function pick() {
		problem = '';
		try {
			const { folders, projects } = await listProjects();
			dialog = { kind: 'pick', folders, projects: projects.filter((p) => p.task) };
		} catch (error) {
			problem = explain(error);
		}
	}

	async function restart(entry: CourseTask) {
		problem = '';
		try {
			const { project } = await api<{ project: string }>('POST', `tasks/${entry.task}/restart`);
			await goto(`#/s/${project}`);
		} catch (error) {
			problem = explain(error);
		}
	}

	const openMenu = (entry: CourseTask, anchor: HTMLElement) => {
		if (!teaching) return void (menu = { label: m.task_more({ name: entry.title }), anchor, main: [{ text: m.task_restart(), run: () => (dialog = { kind: 'restart', entry }) }] });
		menu = {
			label: m.task_more({ name: entry.title }),
			anchor,
			main: [
				{ text: m.task_results(), run: () => void goto(`#/tasks/${entry.task}`) },
				{ text: m.task_open_project(), run: () => void goto(`#/s/${entry.project}`) },
				...(entry.showSolution
					? [{ text: m.solution_hide(), run: () => void set(entry, { showSolution: false }) }]
					: entry.solution
						? [{ text: m.solution_release(), run: () => (dialog = { kind: 'release', entry }) }]
						: []),
				// A draft gets one when it is published.
				...(entry.published ? [{ text: m.task_change_time(), run: () => (dialog = { kind: 'time', entry }) }] : []),
				...(folders.length ? [{ text: m.folder_move(), run: () => (dialog = { kind: 'move', entry }) }] : []),
				...(entry.published ? [{ text: m.publish_withdraw(), run: () => (dialog = { kind: 'withdraw', entry }) }] : []),
				{ text: m.task_keep(), run: () => (dialog = { kind: 'keep', entry }) },
				{ text: m.task_unassign(), danger: true, run: () => (dialog = { kind: 'remove', entry }) }
			]
		};
	};
	const dueText = (due: number | null) => {
		if (!due) return m.task_no_due();
		const time = (row ? shortMomentOf : momentOf)(due);
		return due > now ? m.task_until({ time }) : m.task_over({ time });
	};
</script>

<svelte:head><title>{account.user?.role === 'student' ? m.nav_courses() : m.nav_tasks()} – Brownie</title></svelte:head>
<Header />
{#if teaching && course}
	<ImportArea bind:this={files} text={m.tasks_drop_here({ course: titleOf(course) })} create={(fill) => create(fill)} onopen={openProject} onproblem={(text) => ((problem = text), void refresh())} />
{:else if courses}<NoDrop noCourse={teaching} />{/if}

{#snippet ownCard(p: OwnProject)}
	<li class={{ row }} {@attach movable(p.project)}>
		<div class="name">
			<h3><a href="#/s/{p.project}">{p.title}</a></h3>
			<div><LanguageLabel language={p.language} /></div>
			{#if p.folder !== chosen && p.folder}<p class="folder"><FolderIcon />{nameOf(p.folder)}</p>{/if}
		</div>
		<p class="muted">{m.own_project()}<br />{p.shared ? m.own_shared() : m.own_only_you()}</p>
		<p class="muted">{m.card_changed({ day: dayOf(p.changed) })}</p>
		<div class="buttons"><a class={['button', { small: row }]} href="#/s/{p.project}">{m.task_continue()}</a></div>
		<button type="button" class="more" aria-label={m.project_more({ name: p.title })} aria-haspopup="menu" onclick={(e) => openOwnMenu(p, e.currentTarget)}><More /></button>
	</li>
{/snippet}

{#snippet card(t: CourseTask)}
	<li class={{ draft: !t.published, row }} {@attach teaching && movable(t.task)}>
		<div class="name">
			<h3>{#if teaching}<a href="#/tasks/{t.task}">{t.title}</a>{:else}<button type="button" onclick={() => (t.project ? void open(t.task) : (dialog = { kind: 'begin', entry: t }))}>{t.title}</button>{/if}</h3>
			<div><LanguageLabel language={t.language} /></div>
			{#if t.folder !== chosen && t.folder}<p class="folder"><FolderIcon />{nameOf(t.folder)}</p>{/if}
		</div>
		{#if t.text && !row}<div class="text"><Markdown text={t.text} limit="9.5em" /></div>{/if}
		{#if t.files.length && !row}<div class="text"><TaskFiles task={t.task} files={t.files} /></div>{/if}
		{#if t.published || t.due || row}<p class="muted">{t.published || t.due ? dueText(t.due) : ''}</p>{/if}
		{#if teaching}
			<p>{#if !t.published}{m.task_unpublished()}{:else if course?.members}{m.copies_started({ count: t.started, all: course.members })}{:else}<a class="above" href="#/courses/{id}">{m.copies_no_members()}</a>{/if}</p>
			<div class="buttons">
				{#if t.published}<button type="button" class={['button', { small: row }]} title={m.task_own_title()} onclick={() => open(t.task)}>{t.begun ? m.task_own_continue() : m.task_own_begin()}</button>
				{:else}<button type="button" class={['button primary', { small: row }]} onclick={() => (dialog = { kind: 'publish', entry: t })}>{m.publish_action()}</button>{/if}
				{#if t.solution}
					<div class="solution">
						<a class={['button', { small: row }]} href="#/s/{t.solution}">{m.task_solution()}</a>
						{#if t.showSolution}<span class="released">✓ {row ? `${m.task_solution()}: ` : ''}{m.solution_is_released()}</span>
						{:else}
							<span class="muted">
								{row ? `${m.task_solution()}: ` : ''}{m.solution_is_locked()}
								{#if t.published}<button type="button" class="link-button" onclick={() => (dialog = { kind: 'release', entry: t })}>{m.solution_release_now()}</button>{/if}
							</span>
						{/if}
					</div>
				{/if}
			</div>
		{:else}
			<div class="state">
				{#if t.passed !== null && t.tests}
					<progress max={t.tests} value={t.passed} aria-hidden="true"></progress>
					<p>{m.tests_passed({ passed: t.passed, all: t.tests })}</p>
				{:else if t.project ? t.tests : !t.shared.length}<p>{t.project ? m.tests_none_short() : m.task_not_started()}</p>{/if}
			</div>
			<div class="doing">
				{#each t.shared as other (other.project)}
					<button type="button" class={['button', !t.project && 'primary', { small: row }]} onclick={() => open(t.task, other.project)}>{m.task_join_in({ name: other.owner })}</button>
				{/each}
				<div class="buttons">
					<button type="button" class={['button', (!t.due || t.due > now) && (t.project || !t.shared.length) && 'primary', { small: row }]} onclick={() => open(t.task)}>{t.project ? m.task_continue() : t.shared.length ? m.task_begin_own() : m.task_begin()}</button>
					{#if t.showSolution}<a class={['button', { small: row }]} href="#/tasks/{t.task}/solution">{m.task_solution()}</a>{/if}
				</div>
			</div>
		{/if}
		{#if teaching || (t.project && !t.team)}<button type="button" class="more" aria-label={m.task_more({ name: t.title })} aria-haspopup="menu" onclick={(e) => openMenu(t, e.currentTarget)}><More /></button>{/if}
	</li>
{/snippet}

<main>
	<div class="side">
		{#if courses?.length}
			<label class="field">{m.course_name()}<select class="input" value={id} onchange={(e) => show(e.currentTarget.value)}>{#each courses as c (c.id)}<option value={c.id}>{titleOf(c)}{c.archived ? ` (${m.course_archived()})` : ''}</option>{/each}</select></label>
		{/if}
		{#if !teaching && courses?.length}<button type="button" class="button plain" onclick={() => (dialog = { kind: 'join' })}>{joinText}</button>{/if}
		{#if course && (teaching || folders.length)}
			<FolderTree
				{folders}
				contents={all.map((t) => t.folder)}
				bind:chosen
				all={m.tasks_all()}
				deleteText={(name) => m.folder_delete_tasks({ name })}
				onmove={teaching ? (task, folder) => void run(() => api('PUT', `tasks/${task}/courses/${id}`, { folder })) : (project, folder) => void move(project, folder)}
				change={teaching ? (method, folder, body) => void run(() => api(method, `courses/${id}/folders${folder}`, body)) : undefined}
			/>
		{/if}
	</div>
	<div class="content">
		{#if !teaching}<TakeOver ondone={() => void goto('#/projects')} />{/if}
		<section>
			<div class="page-head">
				<FolderPath {folders} bind:chosen all={course ? (teaching ? m.tasks_of({ course: course.name }) : course.name) : teaching ? m.nav_tasks() : m.nav_courses()} />
				{#if course}
					<div class="actions">
						<input class="input" type="search" {...noFill} placeholder={m.home_search()} aria-label={m.home_search()} bind:value={search} />
						<ListOptions order="taskSort" />
						{#if teaching}<button type="button" class="button primary" aria-haspopup="menu" onclick={(e) => openNewMenu(e.currentTarget)}>{m.task_new()}</button>
						{:else}<button type="button" class="button" onclick={() => (dialog = { kind: 'new' })}>{m.own_new()}</button>{/if}
					</div>
				{/if}
			</div>
			{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
			{#if courses && !courses.length}
				<p>{teaching ? m.tasks_no_course_teacher() : m.tasks_no_course()}</p>
				<button type="button" class="button primary first" onclick={() => (dialog = { kind: teaching ? 'course' : 'join' })}>{teaching ? m.course_new_first() : joinText}</button>
			{:else if tasks}
				{#each groups as group (group.id)}
					{#if groups.length > 1 || group.id !== 'others'}<h2>{group.title}</h2>{/if}
					<ul class={account.view}>{#each group.list as t ('task' in t ? t.task : t.project)}{#if 'task' in t}{@render card(t)}{:else}{@render ownCard(t)}{/if}{/each}</ul>
				{/each}
				{#if empty}<p>{search ? m.home_nothing_found() : all.length ? m.tasks_folder_empty() : teaching ? m.tasks_none_teacher() : m.tasks_none()}</p>{/if}
			{/if}
		</section>
	</div>
</main>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'join'}
	<NameDialog title={joinText} label={m.course_code()} current="" action={m.course_join_action()} ondone={join} onclose={close} />
{:else if dialog?.kind === 'course'}
	<CourseDialog title={m.course_new()} name="" year={schoolYear()} action={m.project_create()} ondone={newCourse} onclose={close} />
{:else if dialog?.kind === 'begin'}
	{const { entry } = $derived(dialog)}
	<BeginDialog task={entry} onbegin={(shared) => (void open(entry.task, shared), close())} onclose={close} />
{:else if dialog?.kind === 'new'}
	<NewProjectDialog title={teaching ? m.task_new() : m.own_new()} text={teaching ? m.task_new_text() : m.own_new_text()} {folders} folder={chosen} create={(fill, folder) => void begin(fill, folder)} onclose={close} />
{:else if dialog?.kind === 'own-rename'}
	{const { project } = $derived(dialog)}
	<NameDialog title={m.project_rename()} current={project.title} action={m.action_rename()} ondone={(name) => run(() => api('PUT', `projects/${project.project}/name`, { name }))} onclose={close} />
{:else if dialog?.kind === 'own-move'}
	{const { project } = $derived(dialog)}
	<FolderDialog {folders} current={project.folder} ondone={(folder) => move(project.project, folder)} onclose={close} />
{:else if dialog?.kind === 'own-delete'}
	{const { project } = $derived(dialog)}
	<ConfirmDialog title={m.project_delete()} text={m.project_delete_account({ name: project.title })} onconfirm={() => run(() => api('DELETE', `projects/${project.project}`))} onclose={close} />
{:else if dialog?.kind === 'pick'}
	<PickProjectDialog title={m.task_add()} text={[m.task_add_text(), m.task_from_project(), m.task_assign_text()]} action={m.task_add_next()} projects={dialog.projects} folders={dialog.folders} browse ondone={(project) => (dialog = { kind: 'assign', task: project.task! })} onclose={() => dialog?.kind === 'pick' && close()} />
{:else if dialog?.kind === 'assign'}
	<TaskFlow mode="assign" task={dialog.task} course={id} folder={chosen || null} ondone={refresh} onclose={close} />
{:else if dialog?.kind === 'time' || dialog?.kind === 'release' || dialog?.kind === 'publish'}
	<TaskFlow mode={dialog.kind} task={dialog.entry.task} course={id} ondone={refresh} onclose={close} />
{:else if dialog?.kind === 'move'}
	{const { entry } = $derived(dialog)}
	<FolderDialog {folders} current={entry.folder} ondone={(folder) => void set(entry, { folder })} onclose={close} />
{:else if dialog?.kind === 'keep'}
	<KeepDialog task={dialog.entry.task} name={dialog.entry.title} onclose={close} />
{:else if dialog?.kind === 'withdraw'}
	{const { entry } = $derived(dialog)}
	<ConfirmDialog title={m.publish_withdraw()} text={m.publish_withdraw_text({ name: entry.title })} action={m.publish_withdraw()} onconfirm={() => set(entry, { published: false })} onclose={close} />
{:else if dialog?.kind === 'restart'}
	{const { entry } = $derived(dialog)}
	<ConfirmDialog title={m.task_restart()} text={m.task_restart_text({ name: entry.title })} action={m.task_restart()} onconfirm={() => restart(entry)} onclose={close}>
		<p>{m.task_restart_history({ history: m.action_history() })}</p>
	</ConfirmDialog>
{:else if dialog?.kind === 'remove'}
	{const { entry } = $derived(dialog)}
	<DeleteTaskDialog name={entry.title} origin={entry.origin} published={entry.published} onconfirm={() => run(() => api('DELETE', `tasks/${entry.task}/courses/${id}`))} onclose={close} />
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
	.side {
		display: flex;
		flex: 1 1 260px;
		min-width: 0;
		flex-direction: column;
		gap: 14px;
	}
	.side > .button {
		align-self: flex-start;
	}
	/* Not as wide or high as a tree next to the content. */
	.side > :global(nav) {
		flex: none;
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
	.first {
		min-height: 54px;
		padding: 0 26px;
		align-self: flex-start;
		font-size: 18px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
		gap: 20px;
		margin: 0;
		padding: 0;
	}
	ul.rows {
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	li {
		position: relative;
		display: flex;
		padding: 18px 20px;
		flex-direction: column;
		gap: 6px;
		border-radius: 20px;
		background: var(--surface);
		list-style: none;
	}
	li:hover {
		box-shadow: var(--shadow);
	}
	h2 {
		font-size: 20px;
	}
	ul + h2 {
		margin-top: 14px;
	}
	h3 {
		padding-right: 36px;
		font-size: 20px;
		overflow-wrap: anywhere;
	}
	h3 button {
		padding: 0;
		border: 0;
		background: transparent;
		font-weight: inherit;
		text-align: left;
		cursor: pointer;
	}
	h3 :is(a, button) {
		color: inherit;
		text-decoration: none;
	}
	/* The whole card opens the task. */
	h3 :is(a, button)::after {
		position: absolute;
		inset: 0;
		border-radius: 20px;
		content: '';
	}
	h3 :is(a, button):focus-visible {
		outline: none;
	}
	h3 :is(a, button):focus-visible::after {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
	/* Only a row has them as columns. */
	.name,
	.state,
	.doing {
		display: contents;
	}
	.doing > .button {
		position: relative;
		z-index: 1;
		align-self: flex-start;
		margin-top: 8px;
	}
	/* Above the link of the whole card. */
	.buttons {
		position: relative;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		margin-top: 8px;
		align-self: flex-start;
	}
	.above {
		position: relative;
		z-index: 1;
	}
	.draft {
		outline: 2px dashed var(--strong);
		outline-offset: -2px;
	}
	.more {
		position: absolute;
		top: 8px;
		right: 8px;
		display: inline-flex;
		width: 44px;
		height: 44px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 12px;
		background: transparent;
		cursor: pointer;
	}
	.more:hover {
		background: var(--hover);
	}
	.folder {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--muted);
		font-size: 15px;
	}
	.solution {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.solution .link-button {
		display: block;
		min-height: 28px;
	}
	.released {
		color: var(--ok);
		font-weight: 600;
	}
	/* Above the link, too, to scroll and for links in it. */
	.text {
		position: relative;
		z-index: 1;
	}
	progress {
		width: 100%;
		height: 8px;
		margin-top: 6px;
		overflow: hidden;
		border: 0;
		border-radius: 4px;
		background: var(--line);
		appearance: none;
	}
	progress::-webkit-progress-bar {
		background: var(--line);
	}
	progress::-webkit-progress-value {
		background: var(--ok);
	}
	progress::-moz-progress-bar {
		background: var(--ok);
	}
	.row {
		display: grid;
		min-height: 60px;
		grid-template-columns: minmax(0, 7fr) minmax(0, 6fr) minmax(0, 5fr) minmax(0, 8fr);
		align-items: center;
		gap: 4px 20px;
		padding: 8px 60px 8px 20px;
	}
	.row,
	.row h3 :is(a, button)::after {
		border-radius: 14px;
	}
	.row h3 {
		padding: 0;
		font-size: 17px;
	}
	.row .name,
	.row .state {
		display: block;
	}
	.row .doing {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
	}
	/* The buttons next to each other, and below them whether the solution is released. */
	.row .solution {
		display: contents;
	}
	.row .solution > span {
		flex-basis: 100%;
		font-size: 15px;
	}
	.row .solution .link-button {
		display: inline;
	}
	.row p {
		font-size: 15px;
	}
	.row :is(.buttons, .doing > .button, progress) {
		margin-top: 0;
		align-self: center;
	}
	@media (max-width: 1100px) {
		.row {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	@media (max-width: 600px) {
		.row {
			grid-template-columns: minmax(0, 1fr);
		}
		main {
			padding: 18px 18px 40px;
		}
	}
</style>
