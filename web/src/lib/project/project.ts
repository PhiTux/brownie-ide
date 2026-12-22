import * as Y from 'yjs';
import { analyse, arrows, className, identifierPlaces } from '../java/source';
import { exportFiles, type Imported, type Position } from './bluej';
import type { Properties } from './properties';
import { writeZip } from './zip';

/**
 * A project is a Yjs document, although one person works on it so far: it
 * keeps two tabs together, and later pupils and teachers.
 *
 *   info      name
 *   files     path → Y.Text, or Uint8Array for a binary file
 *   diagram   path of a class → { x, y }
 *   packages  directory → what package.bluej held
 */
export class Project {
	readonly info: Y.Map<string>;
	readonly files: Y.Map<Y.Text | Uint8Array>;
	readonly diagram: Y.Map<Position>;
	readonly packages: Y.Map<Properties>;

	constructor(readonly doc: Y.Doc = new Y.Doc()) {
		this.info = doc.getMap('info');
		this.files = doc.getMap('files');
		this.diagram = doc.getMap('diagram');
		this.packages = doc.getMap('packages');
	}

	get name(): string {
		return this.info.get('name') ?? '';
	}

	set name(name: string) {
		this.info.set('name', name);
	}

	text(path: string): Y.Text | null {
		const file = this.files.get(path);
		return file instanceof Y.Text ? file : null;
	}

	texts(): Map<string, string> {
		const result = new Map<string, string>();
		for (const [path, file] of this.files) if (file instanceof Y.Text) result.set(path, file.toString());
		return new Map([...result].sort(([a], [b]) => a.localeCompare(b)));
	}

	sources(): Map<string, string> {
		return new Map([...this.texts()].filter(([path]) => path.endsWith('.java')));
	}

	binaries(): Map<string, Uint8Array> {
		return new Map([...this.files].filter((entry): entry is [string, Uint8Array] => entry[1] instanceof Uint8Array));
	}

	fill(imported: Pick<Imported, 'texts' | 'binaries' | 'positions' | 'packages'>, name: string): void {
		this.doc.transact(() => {
			this.name = name;
			for (const [path, text] of imported.texts) this.files.set(path, new Y.Text(text));
			for (const [path, data] of imported.binaries) this.files.set(path, data);
			for (const [path, position] of imported.positions) this.diagram.set(path, position);
			for (const [directory, properties] of imported.packages) this.packages.set(directory, properties);
			this.placeAll();
		});
	}

	/** Gives a text file this content, by changing only what differs. */
	setText(path: string, text: string): void {
		const file = this.text(path);
		if (!file) return void this.files.set(path, new Y.Text(text));
		const old = file.toString();
		if (old === text) return;
		let start = 0;
		while (start < old.length && start < text.length && old[start] === text[start]) start++;
		let end = 0;
		while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
		this.doc.transact(() => {
			file.delete(start, old.length - start - end);
			file.insert(start, text.slice(start, text.length - end));
		});
	}

	/** Goes back to an earlier version, with all its files. */
	restore(version: Pick<Imported, 'texts' | 'binaries' | 'positions' | 'packages'>): void {
		this.doc.transact(() => {
			for (const path of [...this.files.keys()]) if (!version.texts.has(path) && !version.binaries.has(path)) this.remove(path);
			for (const [path, text] of version.texts) this.setText(path, text);
			for (const [path, data] of version.binaries) {
				const old = this.files.get(path);
				if (!(old instanceof Uint8Array) || old.length !== data.length || old.some((byte, i) => byte !== data[i])) this.files.set(path, data);
			}
			for (const [path, position] of version.positions) this.diagram.set(path, position);
			for (const [directory, properties] of version.packages) this.packages.set(directory, properties);
			this.placeAll();
		});
	}

	addText(path: string, text: string): void {
		this.doc.transact(() => {
			this.files.set(path, new Y.Text(text));
			this.placeAll();
		});
	}

	/** Gives every class without a place a free one. */
	placeAll(): void {
		const missing = [...this.sources().keys()].filter((path) => !this.diagram.has(path));
		if (missing.length === 0) return;
		const taken = [...this.diagram.values()];
		// Supertypes and used classes further down, as people draw it.
		const infos = new Map([...this.sources()].map(([path, text]) => [path, analyse(text)]));
		const used = new Map<string, number>();
		for (const arrow of arrows(infos)) used.set(arrow.to, (used.get(arrow.to) ?? 0) + 1);
		missing.sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0));
		for (const path of missing) {
			const position = freePlace(taken);
			taken.push(position);
			this.diagram.set(path, position);
		}
	}

	move(path: string, position: Position): void {
		this.diagram.set(path, { x: Math.max(0, Math.round(position.x)), y: Math.max(0, Math.round(position.y)) });
	}

	remove(path: string): void {
		this.doc.transact(() => {
			this.files.delete(path);
			this.diagram.delete(path);
		});
	}

	/** Renames a class, its file and the places that mention it. */
	renameClass(path: string, name: string): string {
		const from = analyse(this.text(path)?.toString() ?? '').name ?? className(path);
		this.doc.transact(() => {
			for (const source of this.sources().keys()) replaceIdentifier(this.text(source)!, from, name);
		});
		return this.renameFile(path, name);
	}

	/** Renames only the file. Returns the new path. */
	renameFile(path: string, name: string): string {
		const target = path.slice(0, path.lastIndexOf('/') + 1) + name + '.java';
		if (target === path) return path;
		this.doc.transact(() => {
			this.files.set(target, new Y.Text(this.text(path)?.toString() ?? ''));
			const position = this.diagram.get(path);
			if (position) this.diagram.set(target, position);
			this.remove(path);
		});
		return target;
	}

	toZip(): Promise<Uint8Array> {
		const files = exportFiles({
			texts: this.texts(),
			binaries: this.binaries(),
			positions: new Map(this.diagram),
			packages: new Map(this.packages)
		});
		const root = fileName(this.name);
		return writeZip(new Map([...files].map(([path, data]) => [`${root}/${path}`, data])));
	}
}

/** Edits the text in place, so that cursors and undo survive. */
function replaceIdentifier(text: Y.Text, from: string, to: string): void {
	for (const place of identifierPlaces(text.toString(), from).reverse()) {
		text.delete(place, from.length);
		text.insert(place, to);
	}
}

const COLUMN = 170;
const ROW = 100;

function freePlace(taken: Position[]): Position {
	for (let row = 0; ; row++) {
		for (let column = 0; column < 3; column++) {
			const place = { x: 30 + column * COLUMN, y: 30 + row * ROW };
			if (!taken.some((t) => Math.abs(t.x - place.x) < 150 && Math.abs(t.y - place.y) < 70)) return place;
		}
	}
}

/** A name that is a valid file name on Windows, macOS and Linux. */
export function fileName(name: string): string {
	const safe = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^[. ]+|[. ]+$/g, '');
	return safe || 'Projekt';
}
