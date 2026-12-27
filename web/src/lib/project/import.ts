import { analyse } from '../java/source';
import { m } from '../paraglide/messages';
import { ImportError, importFiles, type Imported } from './bluej';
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

/** Reads a ZIP, or the files of a project. */
export async function readChosen(chosen: Chosen[], keepTests: boolean): Promise<{ imported: Imported; name: string } & LeftOut> {
	const read = async (file: File) => new Uint8Array(await file.arrayBuffer());
	const [first] = chosen;
	const isZip = chosen.length === 1 && !first.path.includes('/') && !/\.(java|py)$/.test(first.path);
	const files: Files = isZip ? await readZip(await read(first.file)) : new Map(await Promise.all(chosen.map(async ({ path, file }) => [path.normalize('NFC'), await read(file)] as const)));
	const imported: Imported = importFiles(files);
	const tests = keepTests || imported.language !== 'java' ? [] : [...imported.texts].filter(([path, text]) => path.endsWith('.java') && analyse(text).isTest).map(([path]) => path);
	for (const path of tests) imported.texts.delete(path);
	const name = imported.name ?? nameOf(chosen).replace(/\.(zip|jar|java|py)$/i, '');
	return { imported, name: name.normalize('NFC'), unusable: imported.unusable, tests };
}

const nameOf = (chosen: Chosen[]) => (chosen.find(({ path }) => /\.(java|py)$/.test(path)) ?? chosen[0])?.path.split('/').at(-1) ?? '';

/** Makes a project of a ZIP, or of the files of one. */
export async function importProject(chosen: Chosen[], create: (fill: (project: Project) => void) => Promise<string>, keepTests = true): Promise<{ id: string } & LeftOut> {
	const { imported, name, unusable, tests } = await readChosen(chosen, keepTests);
	return { id: await create((project) => project.fill(imported, name)), unusable, tests };
}

export function importNotes({ unusable, tests }: LeftOut): string {
	return [unusable.length && m.import_unusable({ files: unusable.join(', ') }), tests.length && m.import_tests({ files: tests.join(', ') })].filter(Boolean).join(' ');
}

export function explainImportError(error: unknown, chosen: Chosen[]): string {
	let reason = '';
	if (error instanceof ZipError) reason = error.code === 'too-large' ? m.import_too_large() : m.import_invalid();
	else if (error instanceof ImportError) reason = m.import_no_sources();
	else console.error(error);
	return `${m.import_failed({ name: chosen.length === 1 ? chosen[0].path : nameOf(chosen) || m.import_folder() })} ${reason}`.trim();
}
