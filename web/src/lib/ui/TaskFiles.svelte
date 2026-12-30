<script lang="ts">
	import { m } from '../paraglide/messages';
	import { api, explain } from '../account/api';
	import { uploadPdf } from '../account/draft.svelte';
	import type { TaskFile } from '../account/teaching';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import CloseIcon from './icons/Close.svelte';

	/** The PDFs that belong to the text of a task. onchanged: they can be changed here. */
	let { task, files, onchanged }: { task: string; files: TaskFile[]; onchanged?: (files: TaskFile[]) => void } = $props();
	let picker = $state<HTMLInputElement>();
	let busy = $state(false);
	let problem = $state('');
	let removing = $state.raw<TaskFile | null>(null);
	const address = (file: TaskFile) => `api/tasks/${task}/files/${file.id}/${encodeURIComponent(file.name)}`;

	async function upload(chosen: File[]) {
		busy = true;
		problem = '';
		for (const file of chosen) {
			try {
				onchanged!(await uploadPdf(task, file.name, file));
			} catch (error) {
				problem += `${file.name}: ${explain(error)} `;
			}
		}
		busy = false;
	}
	async function remove(file: TaskFile) {
		problem = '';
		try {
			onchanged!(await api<TaskFile[]>('DELETE', `tasks/${task}/files/${file.id}`));
		} catch (error) {
			problem = explain(error);
		}
	}
</script>

{#if files.length}
	<ul aria-label={m.task_files()}>
		{#each files as file (file.id)}
			<li>
				<a class="open" href={address(file)} target="_blank" rel="noopener" title={m.task_file_open()}>
					<svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true"><path d="M3.500 1.500h7l4 4v13h-11zM10.500 1.500v4h4M6 10h6M6 13.500h6" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round" stroke-linecap="round" /></svg>
					<span>{file.name}</span>
				</a>
				<a class="tool" href={address(file)} download={file.name} aria-label={m.task_file_download({ name: file.name })} title={m.task_file_download({ name: file.name })}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2v9M5 7.500 9 11.500l4-4M2.500 15.500h13" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
				{#if onchanged}<button type="button" class="tool" aria-label={m.task_file_remove({ name: file.name })} title={m.task_file_remove({ name: file.name })} onclick={() => (removing = file)}><CloseIcon /></button>{/if}
			</li>
		{/each}
	</ul>
{/if}
{#if onchanged}
	<button type="button" class="button small upload" disabled={busy} onclick={() => picker?.click()}>{busy ? m.task_file_uploading() : m.task_file_add()}</button>
	<input
		type="file"
		accept=".pdf,application/pdf"
		multiple
		hidden
		data-pdf
		bind:this={picker}
		onchange={(e) => {
			void upload([...(e.currentTarget.files ?? [])]);
			e.currentTarget.value = '';
		}}
	/>
	{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
{/if}
{#if removing}
	{const file = $derived(removing)}
	<ConfirmDialog title={m.task_file_remove({ name: file.name })} text={m.task_file_remove_text()} action={m.action_delete()} onconfirm={() => remove(file)} onclose={() => (removing = null)} />
{/if}

<style>
	ul {
		display: flex;
		margin: 0;
		padding: 0;
		flex-direction: column;
		gap: 6px;
	}
	li {
		display: flex;
		align-items: center;
		border: 1px solid var(--line);
		border-radius: 12px;
		list-style: none;
	}
	.open {
		display: flex;
		min-width: 0;
		min-height: 40px;
		flex: 1;
		align-items: center;
		gap: 10px;
		padding: 4px 12px;
		border-radius: 12px;
	}
	.open span {
		overflow-wrap: anywhere;
	}
	svg {
		flex: none;
	}
	.tool {
		display: inline-flex;
		width: 40px;
		height: 40px;
		flex: none;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 12px;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	.open:hover,
	.tool:hover {
		background: var(--hover);
	}
	.upload {
		align-self: flex-start;
	}
</style>
