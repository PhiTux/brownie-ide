import { analyse } from '../java/source';
import { m } from '../paraglide/messages';
import { hasSources, ImportError, importFiles, type Imported } from './bluej';
import type { Project } from './project';
import { readZip, ZipError, type Files } from './zip';

/** A file the user has chosen; of a folder, with the path in it. */
export interface Chosen {
	path: string;
	file: File;
}

/** What was left out. */
export interface LeftOut {
	unusable: string[];
	/** Test classes. */
	tests: string[];
}

/** What belongs to the text of a task, not to its code. */
export interface TaskParts {
	text: string | null;
	pdfs: { name: string; data: Blob }[];
}

/** As long as the field for it takes. */
export const MAX_TASK_TEXT = 20_000;

/**
 * Takes all PDFs out of what was imported, and the Markdown file if there is
 * only one. Of several in a project, nobody knows which one is meant.
 */
export function takeTaskParts(imported: Pick<Imported, 'texts' | 'binaries'>): TaskParts | null {
	const pdfs = [...imported.binaries].filter(([path]) => /\.pdf$/i.test(path));
	for (const [path] of pdfs) imported.binaries.delete(path);
	const names = pdfs.map(([path]) => path.slice(path.lastIndexOf('/') + 1));
	const notes = [...imported.texts].filter(([path]) => /\.md$/i.test(path));
	const alone = notes.length === imported.texts.size && !imported.binaries.size;
	let text: string | null = null;
	if (notes.length === 1 || (alone && notes.length)) {
		const whole = notes
			.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
			.map(([, text]) => text.trim())
			.join('\n\n');
		if (whole.length <= MAX_TASK_TEXT) {
			text = whole;
			for (const [path] of notes) imported.texts.delete(path);
		} else if (alone) throw new ImportError('text-too-long');
	}
	if (text === null && !pdfs.length) return null;
	// Those of the same name from several folders have to stay apart.
	return { text, pdfs: pdfs.map(([path, data], i) => ({ name: names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : path.replaceAll('/', ' - '), data: new Blob([data as BlobPart], { type: 'application/pdf' }) })) };
}

/** Reads a ZIP, or the files of a project. forTask: what belongs to the text of a task is apart, and may be all there is. */
export async function readChosen(chosen: Chosen[], { keepTests, forTask = false }: { keepTests: boolean; forTask?: boolean }): Promise<{ imported: Imported; name: string; parts: TaskParts | null } & LeftOut> {
	const read = async (file: File) => new Uint8Array(await file.arrayBuffer());
	const [first] = chosen;
	const isZip = chosen.length === 1 && !first.path.includes('/') && !/\.(java|py|md|pdf)$/i.test(first.path);
	const files: Files = isZip ? await readZip(await read(first.file)) : new Map(await Promise.all(chosen.map(async ({ path, file }) => [path.normalize('NFC'), await read(file)] as const)));
	const imported: Imported = importFiles(files, forTask);
	const parts = forTask ? takeTaskParts(imported) : null;
	if (!parts && !hasSources(imported)) throw new ImportError('no-sources');
	const tests = keepTests || imported.language !== 'java' ? [] : [...imported.texts].filter(([path, text]) => path.endsWith('.java') && analyse(text).isTest).map(([path]) => path);
	for (const path of tests) imported.texts.delete(path);
	const name = imported.name ?? nameOf(chosen).replace(/\.(zip|jar|java|py)$/i, '');
	return { imported, parts, name: name.normalize('NFC'), unusable: imported.unusable, tests };
}

const nameOf = (chosen: Chosen[]) => (chosen.find(({ path }) => /\.(java|py)$/.test(path)) ?? chosen[0])?.path.split('/').at(-1) ?? '';

/** Makes a project of a ZIP, or of the files of one. forTask: for a teacher with an account. */
export async function importProject(chosen: Chosen[], create: (fill: (project: Project) => void) => Promise<string>, { keepTests = true, forTask = false } = {}): Promise<{ id: string; parts: TaskParts | null } & LeftOut> {
	const { imported, name, parts, unusable, tests } = await readChosen(chosen, { keepTests, forTask });
	if (!hasSources(imported)) throw new ImportError('only-task');
	return { parts, id: await create((project) => project.fill(imported, name)), unusable, tests };
}

export function importNotes({ unusable, tests }: LeftOut): string {
	return [unusable.length && m.import_unusable({ files: unusable.join(', ') }), tests.length && m.import_tests({ files: tests.join(', ') })].filter(Boolean).join(' ');
}

export function explainImportError(error: unknown, chosen: Chosen[]): string {
	let reason = '';
	if (error instanceof ZipError) reason = error.code === 'too-large' ? m.import_too_large() : m.import_invalid();
	else if (error instanceof ImportError) reason = { 'no-sources': m.import_no_sources, 'only-task': m.import_only_task, 'text-too-long': m.import_text_too_long }[error.code]();
	else console.error(error);
	return `${m.import_failed({ name: chosen.length === 1 ? chosen[0].path : nameOf(chosen) || m.import_folder() })} ${reason}`.trim();
}
