<script lang="ts" module>
	/** This browser remembers what was chosen last. */
	function stored(): Language {
		try {
			return localStorage.getItem('language-of-projects') === 'python' ? 'python' : 'java';
		} catch {
			return 'java';
		}
	}
</script>

<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { Folder } from '../account/projects';
	import type { Language } from '../project/language';
	import type { Project } from '../project/project';
	import Combobox from './Combobox.svelte';
	import Dialog from './Dialog.svelte';
	import { folderOptions } from './FolderDialog.svelte';
	import { noFill } from './noFill';

	interface Props {
		title?: string;
		text?: string;
		/** To choose one of them. */
		folders?: Folder[];
		folder?: string | null;
		create: (fill: (project: Project) => void, folder: string | null) => void;
		onclose: () => void;
	}
	let { title = m.home_new(), text, folders = [], folder = null, create, onclose }: Props = $props();
	// svelte-ignore state_referenced_locally
	let place = $state(folder ?? '');
	const id = $props.id();
	let name = $state(m.project_untitled());
	let language = $state<Language>(stored());
	const languages: { value: Language; name: string; text: string }[] = [
		{ value: 'java', name: 'Java', text: m.project_language_java() },
		{ value: 'python', name: 'Python', text: m.project_language_python() }
	];

	function submit() {
		try {
			localStorage.setItem('language-of-projects', language);
		} catch {
			// Then it is chosen anew each time.
		}
		create((project) => {
			project.name = name.trim() || m.project_untitled();
			project.language = language;
			if (language === 'python') project.addText('main.py', `print("${m.python_hello()}")\n`);
		}, place || null);
		onclose();
	}
</script>

<Dialog {title} {onclose} onsubmit={submit}>
	{#if text}<p>{text}</p>{/if}
	<div class="field">
		<label for={id}>{m.project_name()}</label>
		<!-- svelte-ignore a11y_autofocus (a dialog the user opened to type here) -->
		<input {id} class="input" autofocus maxlength="100" {...noFill} bind:value={name} onfocus={(e) => e.currentTarget.select()} />
	</div>
	<fieldset>
		<legend>{m.project_language()}</legend>
		{#each languages as { value, name, text } (value)}
			<label class={['choice', value]}>
				<input type="radio" name="language" {value} bind:group={language} />
				<span><strong>{name}</strong><small>{text}</small></span>
			</label>
		{/each}
	</fieldset>
	{#if folders.length}<Combobox label={m.folder_target()} options={folderOptions(folders)} bind:value={place} />{/if}
	{#snippet actions()}
		<button class="button primary">{m.project_create()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_cancel()}</button>
	{/snippet}
</Dialog>

<style>
	fieldset {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 6px;
		padding: 0;
		font-size: 15px;
	}
	.choice {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--strong);
		border-radius: 12px;
		cursor: pointer;
	}
	.choice:hover {
		background: var(--hover);
	}
	.choice:has(:checked) {
		border-color: var(--color);
		box-shadow: inset 0 0 0 1px var(--color);
	}
	.choice input {
		margin: 1px 0 0;
		accent-color: var(--color);
	}
	.java {
		--color: var(--java);
	}
	.python {
		--color: var(--python);
	}
	small {
		display: block;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.35;
	}
	@media (max-width: 420px) {
		fieldset {
			grid-template-columns: 1fr;
		}
	}
</style>
