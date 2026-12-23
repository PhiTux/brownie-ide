<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import { listProjects, type ServerEntry } from '../account/projects';
	import Dialog from './Dialog.svelte';

	interface Props {
		title: string;
		current: { title: string; text: string; team: boolean };
		action: string;
		/** Asks for a project to start with. */
		withSource?: boolean;
		ondone: (title: string, text: string, team: boolean, from: string | null) => Promise<void>;
		onclose: () => void;
	}
	let { title, current, action, withSource = false, ondone, onclose }: Props = $props();
	// svelte-ignore state_referenced_locally
	let data = $state({ title: current.title, text: current.text, team: current.team });
	let from = $state('');
	let projects = $state.raw<ServerEntry[]>([]);
	let problem = $state('');
	let busy = $state(false);
	// svelte-ignore state_referenced_locally
	if (withSource) void listProjects().then((list) => (projects = list.projects));

	async function submit() {
		if (busy) return;
		busy = true;
		problem = '';
		try {
			await ondone(data.title, data.text, data.team, from || null);
			onclose();
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
	}
</script>

<Dialog {title} {onclose} onsubmit={submit} width="620px">
	<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
	<label class="field">{m.task_name()}<input class="input" autofocus required maxlength="100" autocomplete="off" bind:value={data.title} /></label>
	<label class="field">{m.task_text()}<textarea class="input" rows="10" bind:value={data.text}></textarea></label>
	<fieldset>
		<legend>{m.task_kind()}</legend>
		<label class="check"><input type="radio" value={false} bind:group={data.team} />{m.task_kind_single()}</label>
		<label class="check"><input type="radio" value={true} bind:group={data.team} />{m.task_kind_team()}</label>
		<p class="muted">{data.team ? m.task_kind_team_text() : m.task_kind_single_text()}</p>
	</fieldset>
	{#if withSource}
		<label class="field">
			{m.task_source()}
			<select class="input" bind:value={from}>
				<option value="">{m.task_source_empty()}</option>
				{#each projects as project (project.id)}<option value={project.id}>{project.name}</option>{/each}
			</select>
		</label>
		<p class="muted">{m.task_source_hint()}</p>
	{/if}
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button class="button primary" disabled={busy}>{action}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-weight: 600;
	}
	textarea {
		padding: 10px 12px;
		resize: vertical;
	}
</style>
