<script lang="ts">
	import { goto } from '$app/navigation';
	import { asset } from '$app/paths';
	import { examples } from '../examples/index';
	import { m } from '../paraglide/messages';
	import { createProject, deleteProject, listProjects, renameProject, type Entry } from '../project/store';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Header from './Header.svelte';
	import ImportArea from './ImportArea.svelte';
	import Menu, { type MenuContent } from './Menu.svelte';
	import NewProjectDialog from './NewProjectDialog.svelte';
	import LanguageLabel from './LanguageLabel.svelte';
	import NameDialog from './NameDialog.svelte';
	import ProjectCard from './ProjectCard.svelte';

	let projects = $state.raw<Entry[]>([]);
	let problem = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new' } | { kind: 'rename' | 'delete'; entry: Entry } | null>(null);
	let files: ImportArea;

	const refresh = () =>
		listProjects().then(
			(list) => (projects = list),
			() => (problem = m.home_storage_failed())
		);
	void refresh();

	const open = (id: string) => goto(`#/p/${id}`);

	async function create(fill: Parameters<typeof createProject>[0]) {
		try {
			await open(await createProject(fill));
		} catch (error) {
			console.error(error);
			problem = m.home_storage_failed();
		}
	}

	function openMenu(entry: Entry, anchor: HTMLElement) {
		menu = {
			label: m.project_more({ name: entry.name }),
			anchor,
			main: [
				{ text: m.action_rename(), run: () => (dialog = { kind: 'rename', entry }) },
				{ text: m.action_delete(), danger: true, run: () => (dialog = { kind: 'delete', entry }) }
			]
		};
	}
</script>

<svelte:head><title>Brownie</title></svelte:head>
<ImportArea bind:this={files} create={createProject} onopen={open} onproblem={(text) => ((problem = text), void refresh())} />

<Header />
<div class="page">
	<main>
		<section class="intro">
			<img src={asset('brownie.webp')} alt="" width="168" height="168" />
			<div>
				<h1>{m.home_title()}</h1>
				<p>{m.home_text()}</p>
				<div class="actions">
					<button type="button" class="button primary large" onclick={() => (dialog = { kind: 'new' })}>{m.home_new()}</button>
					<button type="button" class="button large" onclick={() => files.pick()}>{m.home_open()}</button>
				</div>
				<p class="error-text" role="alert">{problem}</p>
			</div>
		</section>
		{#if projects.length}
			<section aria-labelledby="here">
				<div class="heading">
					<h2 id="here">{m.home_here()}</h2>
					<p>{m.home_here_text()}</p>
				</div>
				<ul>
					{#each projects as entry (entry.id)}
						<ProjectCard href="#/p/{entry.id}" name={entry.name} changed={entry.changed} summary={entry} onmenu={(anchor) => openMenu(entry, anchor)} />
					{/each}
				</ul>
			</section>
		{/if}
		<section aria-labelledby="examples">
			<div class="heading"><h2 id="examples">{m.home_examples()}</h2></div>
			<ul>
				{#each examples as example (example.name)}
					<li>
						<div class="text">
							<h3><button type="button" class="link" onclick={() => create((project) => project.fill(example.content, example.name()))}>{example.name()}</button></h3>
							<p><LanguageLabel language={example.content.language} /> {example.text()}</p>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	</main>
	<footer>
		<a href="https://github.com/PhiTux/brownie-ide" rel="external">{m.home_source()}</a>
		<a href="https://github.com/PhiTux/browser-jvm" rel="external">{m.home_runtime()}</a>
		<a href="https://github.com/pyodide/pyodide" rel="external">{m.home_python()}</a>
	</footer>
</div>

{#if menu}{#key menu}<Menu {...menu} onclose={() => (menu = null)} />{/key}{/if}
{#if dialog?.kind === 'new'}
	<NewProjectDialog create={create} onclose={() => (dialog = null)} />
{:else if dialog?.kind === 'rename'}
	{const entry = $derived(dialog.entry)}
	<NameDialog title={m.project_rename()} current={entry.name} action={m.action_rename()} ondone={(name) => void renameProject(entry.id, name).then(refresh)} onclose={() => (dialog = null)} />
{:else if dialog?.kind === 'delete'}
	{const entry = $derived(dialog.entry)}
	<ConfirmDialog title={m.project_delete()} text={m.project_delete_text({ name: entry.name })} onconfirm={() => void deleteProject(entry.id).then(refresh)} onclose={() => (dialog = null)} />
{/if}

<style>
	.page {
		max-width: 1200px;
		margin: 0 auto;
		padding: 0 32px 56px;
	}
	main {
		display: flex;
		flex-direction: column;
		gap: 48px;
	}
	.intro {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 20px 48px;
		padding-top: 44px;
	}
	.intro > div {
		flex: 1 1 420px;
	}
	.intro > img {
		width: clamp(130px, 22vw, 250px);
		height: auto;
	}
	h1 {
		font-size: clamp(36px, 5.5vw, 58px);
		letter-spacing: -0.03em;
		line-height: 1.05;
	}
	.intro p:not(.error-text) {
		max-width: 34em;
		margin: 18px 0 26px;
		color: var(--muted);
		font-size: 19px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	.large {
		min-height: 54px;
		padding: 0 26px;
		font-size: 18px;
	}
	.error-text {
		min-height: 1.5em;
		margin-top: 12px;
	}
	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 20px;
		margin-bottom: 18px;
	}
	.heading p,
	.text p {
		color: var(--muted);
		font-size: 15px;
	}
	h2 {
		font-size: 24px;
		letter-spacing: -0.01em;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
		gap: 20px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		position: relative;
		overflow: hidden;
		border-radius: 20px;
		background: var(--surface);
	}
	li:hover {
		box-shadow: var(--shadow);
	}
	.text {
		padding: 16px 20px 18px;
	}
	h3 {
		font-size: 19px;
		overflow-wrap: anywhere;
	}
	.link {
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font-weight: 700;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}
	/* The whole card opens the project. */
	.link::after {
		position: absolute;
		inset: 0;
		border-radius: 20px;
		content: '';
	}
	.link:focus-visible {
		outline: none;
	}
	.link:focus-visible::after {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 28px;
		margin-top: 56px;
		font-size: 15px;
	}
	footer a {
		color: var(--muted);
		font-weight: 400;
	}
	@media (max-width: 600px) {
		.page {
			padding: 0 18px 40px;
		}
	}
</style>
