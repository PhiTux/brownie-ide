<script lang="ts">
	import { goto } from '$app/navigation';
	import { asset } from '$app/paths';
	import { examples } from '#lib/examples/index.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { explainImportError, importProject } from '#lib/project/import.js';
	import { createProject, deleteProject, listProjects, renameProject, type Entry } from '#lib/project/store.js';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import More from '#lib/ui/icons/More.svelte';
	import Menu, { type MenuContent } from '#lib/ui/Menu.svelte';
	import NameDialog from '#lib/ui/NameDialog.svelte';
	import ProjectPicture from '#lib/ui/ProjectPicture.svelte';
	import { theme, toggleLanguage } from '#lib/ui/theme.svelte.js';

	let projects = $state.raw<Entry[]>([]);
	let problem = $state('');
	let menu = $state.raw<MenuContent | null>(null);
	let dialog = $state.raw<{ kind: 'new' } | { kind: 'rename' | 'delete'; entry: Entry } | null>(null);
	let dragging = $state(false);
	let picker: HTMLInputElement;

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

	async function importFiles(files: File[]) {
		if (files.length === 0) return;
		problem = '';
		try {
			const { id, unusable } = await importProject(files);
			if (unusable.length) {
				problem = m.import_unusable({ files: unusable.join(', ') });
				await refresh();
			} else await open(id);
		} catch (error) {
			problem = explainImportError(error, files[0].name);
		}
	}

	const day = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });
	function changed(time: number): string {
		const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
		const days = Math.round((midnight(time) - midnight(Date.now())) / 86_400_000);
		return days > -7 ? day.format(days, 'day') : new Date(time).toLocaleDateString(getLocale());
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

<svelte:head><title>BROWNIE</title></svelte:head>
<svelte:window
	ondragover={(e) => {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragging = false;
	}}
	ondrop={(e) => {
		e.preventDefault();
		dragging = false;
		void importFiles([...(e.dataTransfer?.files ?? [])]);
	}}
/>

<div class="page">
	<header>
		<img src={asset('logo.webp')} alt="" width="40" height="40" />
		<strong>BROWNIE</strong>
		<span class="subtitle">{m.app_subtitle()}</span>
		<span class="space"></span>
		<button type="button" class="button plain" onclick={toggleLanguage}>{m.action_language()}</button>
		<button type="button" class="button plain" onclick={theme.toggle}>{theme.dark ? m.action_light() : m.action_dark()}</button>
	</header>
	<main>
		<section class="intro">
			<img src={asset('brownie.webp')} alt="" width="168" height="168" />
			<div>
				<h1>{m.home_title()}</h1>
				<p>{m.home_text()}</p>
				<div class="actions">
					<button type="button" class="button primary large" onclick={() => (dialog = { kind: 'new' })}>{m.home_new()}</button>
					<button type="button" class="button large" onclick={() => picker.click()}>{m.home_open()}</button>
					<input
						type="file"
						accept=".zip,.jar,.java"
						multiple
						hidden
						bind:this={picker}
						onchange={() => {
							void importFiles([...(picker.files ?? [])]);
							picker.value = '';
						}}
					/>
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
						<li>
							<ProjectPicture places={entry.places} lines={entry.lines} />
							<div class="text">
								<h3><a href="#/p/{entry.id}">{entry.name}</a></h3>
								<p>{m.home_classes({ count: entry.classes })}, {changed(entry.changed)}</p>
							</div>
							<button type="button" class="more" aria-label={m.project_more({ name: entry.name })} aria-haspopup="menu" onclick={(e) => openMenu(entry, e.currentTarget)}><More /></button>
						</li>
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
							<p>{example.text()}</p>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	</main>
	<footer>
		<a href="https://github.com/PhiTux/brownie-ide" rel="external">{m.home_source()}</a>
		<a href="https://github.com/PhiTux/browser-jvm" rel="external">{m.home_runtime()}</a>
	</footer>
</div>

{#if dragging}<div class="drop">{m.home_drop()}</div>{/if}
{#if menu}<Menu {...menu} onclose={() => (menu = null)} />{/if}
{#if dialog?.kind === 'new'}
	<NameDialog title={m.home_new()} current={m.project_untitled()} action={m.project_create()} ondone={(name) => create((project) => (project.name = name))} onclose={() => (dialog = null)} />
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
		padding: 20px 32px 56px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	header strong {
		font-size: 20px;
	}
	.subtitle {
		color: var(--muted);
		font-size: 15px;
	}
	.space {
		flex: 1;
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
		padding: 16px 56px 18px 20px;
	}
	h3 {
		font-size: 19px;
		overflow-wrap: anywhere;
	}
	h3 a,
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
	h3 a::after,
	.link::after {
		position: absolute;
		inset: 0;
		border-radius: 20px;
		content: '';
	}
	h3 a:focus-visible,
	.link:focus-visible {
		outline: none;
	}
	h3 a:focus-visible::after,
	.link:focus-visible::after {
		outline: 3px solid var(--accent);
		outline-offset: -3px;
	}
	.more {
		position: absolute;
		right: 8px;
		bottom: 16px;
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
	.drop {
		position: fixed;
		inset: 14px;
		display: grid;
		place-items: center;
		border: 3px dashed var(--accent);
		border-radius: 24px;
		background: color-mix(in srgb, var(--surface) 88%, transparent);
		font-size: 28px;
		font-weight: 700;
		pointer-events: none;
	}
	@media (max-width: 600px) {
		.page {
			padding: 16px 18px 40px;
		}
		.subtitle {
			display: none;
		}
	}
</style>
