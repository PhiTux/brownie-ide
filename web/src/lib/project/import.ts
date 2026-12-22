import { analyse } from '../java/source';
import { m } from '../paraglide/messages';
import { ImportError, importFiles, type Imported } from './bluej';
import type { Project } from './project';
import { readZip, ZipError, type Files } from './zip';

export interface ImportResult {
	id: string;
	unusable: string[];
	/** Test classes that were left out. */
	tests: string[];
}

/** Makes a project of a ZIP, or of single .java files. */
export async function importProject(chosen: File[], create: (fill: (project: Project) => void) => Promise<string>, keepTests = true): Promise<ImportResult> {
	const read = async (file: File) => new Uint8Array(await file.arrayBuffer());
	const isZip = chosen.length === 1 && !chosen[0].name.endsWith('.java');
	const files: Files = isZip ? await readZip(await read(chosen[0])) : new Map(await Promise.all(chosen.map(async (file) => [file.name.normalize('NFC'), await read(file)] as const)));
	const imported: Imported = importFiles(files);
	const tests = keepTests ? [] : [...imported.texts].filter(([path, text]) => path.endsWith('.java') && analyse(text).isTest).map(([path]) => path);
	for (const path of tests) imported.texts.delete(path);
	const name = imported.name ?? chosen[0].name.replace(/\.(zip|jar|java)$/i, '');
	return { id: await create((project) => project.fill(imported, name.normalize('NFC'))), unusable: imported.unusable, tests };
}

export function explainImportError(error: unknown, name: string): string {
	let reason = '';
	if (error instanceof ZipError) reason = error.code === 'too-large' ? m.import_too_large() : m.import_invalid();
	else if (error instanceof ImportError) reason = m.import_no_sources();
	else console.error(error);
	return `${m.import_failed({ name })} ${reason}`.trim();
}
