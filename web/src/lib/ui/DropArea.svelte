<script lang="ts" module>
	/** Files dropped anywhere on the page; of a folder, all that is in it. */
	async function filesOf(transfer: DataTransfer): Promise<Chosen[]> {
		// Both have to be read before anything is waited for.
		const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.() ?? null).filter((entry) => entry !== null);
		const plain = [...transfer.files];
		if (!entries.some((entry) => entry.isDirectory)) return plain.map((file) => ({ path: file.name, file }));
		const result: Chosen[] = [];
		let bytes = 0;
		const add = async (entry: FileSystemEntry, directory: string): Promise<void> => {
			const path = directory + entry.name;
			if (entry.isFile) {
				const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
				bytes += file.size;
				if (result.push({ path, file }) > MAX_FILES || bytes > MAX_BYTES) throw new ZipError('too-large');
			} else if (!/^(\.|__MACOSX$|node_modules$)/.test(entry.name)) {
				const reader = (entry as FileSystemDirectoryEntry).createReader();
				// It gives about 100 at a time, and none when it is done.
				for (let some; (some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))).length; ) for (const entry of some) await add(entry, `${path}/`);
			}
		};
		for (const entry of entries) await add(entry, '');
		return result;
	}
</script>

<script lang="ts">
	import type { Chosen } from '../project/import';
	import { MAX_BYTES, MAX_FILES, ZipError } from '../project/zip';

	interface Props {
		text: string;
		/** Says that nothing can be dropped here; the text says why. */
		refused?: string;
		/** Gets a promise, as reading a folder may fail. */
		ondropped: (files: Promise<Chosen[]>) => void;
	}
	let { text, refused, ondropped }: Props = $props();
	let dragging = $state(false);
	const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
</script>

<!-- Before all others: the editor would put the files into the code. -->
<svelte:window
	ondragovercapture={(e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragging = false;
	}}
	ondropcapture={(e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		e.stopPropagation();
		dragging = false;
		ondropped(filesOf(e.dataTransfer!));
	}}
/>
{#if dragging}<div class={['drop', { refused }]}>{#if refused}<p>{refused}</p><small>{text}</small>{:else}{text}{/if}</div>{/if}

<style>
	.drop {
		position: fixed;
		z-index: 20;
		inset: 14px;
		display: grid;
		place-items: center;
		padding: 24px;
		border: 3px dashed var(--accent);
		border-radius: 24px;
		background: color-mix(in srgb, var(--surface) 88%, transparent);
		font-size: 28px;
		font-weight: 700;
		text-align: center;
		pointer-events: none;
	}
	.refused {
		align-content: center;
		gap: 16px;
		border-color: var(--error);
	}
	.refused p {
		color: var(--error);
	}
	small {
		max-width: 34em;
		font-size: 20px;
		font-weight: 500;
	}
</style>
