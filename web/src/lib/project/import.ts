import { m } from '../paraglide/messages';
import { ImportError, importFiles, type Imported } from './bluej';
import { createProject } from './store';
import { readZip, ZipError, type Files } from './zip';

export interface ImportResult {
	id: string;
	unusable: string[];
}

/** Opens a ZIP, or single .java files, as a new project. */
export async function importProject(chosen: File[]): Promise<ImportResult> {
	const read = async (file: File) => new Uint8Array(await file.arrayBuffer());
	const isZip = chosen.length === 1 && !chosen[0].name.endsWith('.java');
	const files: Files = isZip ? await readZip(await read(chosen[0])) : new Map(await Promise.all(chosen.map(async (file) => [file.name.normalize('NFC'), await read(file)] as const)));
	const imported: Imported = importFiles(files);
	const name = imported.name ?? chosen[0].name.replace(/\.(zip|jar|java)$/i, '');
	return { id: await createProject((project) => project.fill(imported, name.normalize('NFC'))), unusable: imported.unusable };
}

export function explainImportError(error: unknown, name: string): string {
	let reason = '';
	if (error instanceof ZipError) reason = error.code === 'too-large' ? m.import_too_large() : m.import_invalid();
	else if (error instanceof ImportError) reason = m.import_no_sources();
	else console.error(error);
	return `${m.import_failed({ name })} ${reason}`.trim();
}
