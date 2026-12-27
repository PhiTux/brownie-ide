<script lang="ts">
	import { m } from '../paraglide/messages';
	import { readFiles, type Imported } from '../project/bluej';
	import { api, ApiError, explain, fromBase64 } from '../account/api';
	import type { Connection } from '../account/connection.svelte';
	import Compare from './Compare.svelte';
	import { momentOf } from './dates';
	import Dialog from './Dialog.svelte';
	import { noFill } from './noFill';

	interface Version {
		id: string;
		time: number;
		kind: 'auto' | 'saved' | 'compiled' | 'named' | 'due' | 'restored';
		label: string;
		authors: string[];
	}

	let { connection, onclose }: { connection: Connection; onclose: () => void } = $props();
	const { project } = $derived(connection);
	let versions = $state.raw<Version[] | null>(null);
	let chosen = $state.raw<{ version: Version; files: Imported } | null>(null);
	let path = $state('');
	let label = $state('');
	let problem = $state('');

	async function attempt(what: () => Promise<void>) {
		problem = '';
		try {
			await what();
		} catch (error) {
			problem = explain(error);
		}
	}

	/** Keeps the present state as a version. */
	async function save(kind: Version['kind'], label = '') {
		if (connection.info.mayWrite) {
			if (!(await connection.flush())) throw new ApiError('offline');
			await api('POST', `projects/${connection.id}/versions`, { kind, label });
		}
		versions = await api<Version[]>('GET', `projects/${connection.id}/versions`);
	}
	// First what is there now, so that it is in the list as well.
	// svelte-ignore state_referenced_locally
	void attempt(() => save('auto'));

	const choose = (version: Version) =>
		attempt(async () => {
			const files = await api<Record<string, string>>('GET', `projects/${connection.id}/versions/${version.id}`);
			chosen = { version, files: readFiles(new Map(Object.entries(files).map(([path, data]) => [path, fromBase64(data)]))) };
			path = changes[0]?.path ?? '';
		});

	/** The files that were different then. */
	const changes = $derived.by(() => {
		if (!chosen) return [];
		const now = project.texts();
		const { texts } = chosen.files;
		return [...new Set([...texts.keys(), ...now.keys()])]
			.filter((path) => texts.get(path) !== now.get(path))
			.sort()
			.map((path) => ({ path, then: texts.get(path), now: now.get(path) }));
	});
	const change = $derived(changes.find((c) => c.path === path) ?? changes[0]);

	const restore = () =>
		attempt(async () => {
			const { version, files } = chosen!;
			project.restore(files);
			chosen = null;
			await save('restored', momentOf(version.time));
		});

	function restoreFile() {
		if (change.then === undefined) project.remove(change.path);
		else if (project.text(change.path)) project.setText(change.path, change.then);
		else project.addText(change.path, change.then);
		chosen = { ...chosen! }; // compare again
	}

	const titleOf = (version: Version) => ({ auto: () => m.version_auto(), saved: () => m.version_saved(), compiled: () => m.version_compiled(), named: () => version.label, due: () => m.version_due(), restored: () => m.version_restored() })[version.kind]();
</script>

<Dialog title={m.history_title()} {onclose} width="1100px">
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#if connection.info.mayWrite}
		<div class="save">
			<input class="input" aria-label={m.history_name()} placeholder={m.history_name()} maxlength="100" {...noFill} bind:value={label} />
			<button
				type="button"
				class="button"
				disabled={!label.trim()}
				onclick={() =>
					attempt(async () => {
						await save('named', label);
						label = '';
					})}>{m.history_save()}</button
			>
		</div>
	{/if}
	<div class="history">
		<ol aria-label={m.history_title()}>
			{#each versions ?? [] as version, i (version.id)}
				<li>
					<button type="button" aria-current={chosen?.version.id === version.id ? 'true' : undefined} onclick={() => choose(version)}>
						<strong>{i === 0 ? `${titleOf(version)} (${m.history_now()})` : titleOf(version)}</strong>
						<span>{momentOf(version.time)}</span>
						{#if version.authors.length}<span>{version.authors.join(', ')}</span>{/if}
					</button>
				</li>
			{/each}
		</ol>
		<div class="detail">
			{#if !chosen}
				<p class="muted">{versions ? m.history_choose() : m.project_opening()}</p>
			{:else if !change}
				<p>{m.history_same()}</p>
			{:else}
				<div class="bar">
					<select class="input" aria-label={m.history_file()} bind:value={path}>{#each changes as c (c.path)}<option value={c.path}>{c.path}</option>{/each}</select>
					{#if connection.info.mayWrite}
						<button type="button" class="button" onclick={restoreFile}>{m.history_restore_file()}</button>
						<button type="button" class="button primary" onclick={restore}>{m.history_restore()}</button>
					{/if}
				</div>
				{#key change}<Compare {path} left={change.then ?? ''} right={change.now ?? ''} leftTitle={change.then === undefined ? m.history_missing_then() : momentOf(chosen.version.time)} rightTitle={change.now === undefined ? m.history_missing_now() : m.history_current()} />{/key}
			{/if}
		</div>
	</div>
</Dialog>

<style>
	.save,
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.save .input {
		flex: 1 1 260px;
		max-width: 420px;
	}
	.bar .input {
		flex: 1 1 180px;
	}
	.history {
		display: flex;
		flex-wrap: wrap;
		gap: 18px;
	}
	ol {
		display: flex;
		max-height: 62vh;
		flex: 1 1 260px;
		margin: 0;
		padding: 0;
		overflow: auto;
		flex-direction: column;
		gap: 2px;
		list-style: none;
	}
	li button {
		display: flex;
		width: 100%;
		padding: 9px 12px;
		flex-direction: column;
		border: 0;
		border-radius: 12px;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	li button:hover {
		background: var(--hover);
	}
	li button[aria-current] {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	li button:focus-visible {
		outline-offset: -3px;
	}
	li span {
		color: var(--muted);
		font-size: 14px;
	}
	.detail {
		display: flex;
		min-width: 0;
		height: 62vh;
		flex: 3 1 520px;
		flex-direction: column;
		gap: 12px;
	}
</style>
