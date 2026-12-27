// The projects of this browser. Each one is a Yjs document in an IndexedDB
// database of its own; "brownie" holds the list for the start page.

import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import { analyse, arrows } from '../java/source';
import type { Position } from './bluej';
import type { Language } from './language';
import { Project } from './project';

/** What the overview shows of a project. */
export interface Summary {
	/** Missing: Java. */
	language?: Language;
	/** Of a project in Python, its files with code. */
	classes: number;
	/** For the small picture: places, and which ones are connected. */
	places: Position[];
	lines: [number, number][];
}

export interface Entry extends Summary {
	id: string;
	name: string;
	changed: number;
}

const documentName = (id: string) => `brownie-project-${id}`;

function database(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('brownie', 1);
		request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function withProjects<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const db = await database();
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction('projects', mode);
			const request = run(transaction.objectStore('projects'));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error);
		});
	} finally {
		db.close();
	}
}

export async function listProjects(): Promise<Entry[]> {
	const all: Entry[] = await withProjects('readonly', (store) => store.getAll());
	return all.sort((a, b) => b.changed - a.changed);
}

export function summarize(project: Project): Summary {
	if (project.language === 'python') return { language: 'python', classes: project.sources().size, places: [], lines: [] };
	const infos = new Map([...project.sources()].map(([path, text]) => [path, analyse(text)]));
	const paths = [...infos.keys()];
	return {
		classes: paths.length,
		places: paths.map((path) => project.diagram.get(path) ?? { x: 0, y: 0 }),
		lines: arrows(infos).map((arrow) => [paths.indexOf(arrow.from), paths.indexOf(arrow.to)])
	};
}

const describe = (id: string, project: Project, changed: number): Entry => ({ id, name: project.name, changed, ...summarize(project) });

export async function createProject(fill: (project: Project) => void): Promise<string> {
	const id = crypto.randomUUID();
	const project = new Project();
	const persistence = new IndexeddbPersistence(documentName(id), project.doc);
	await persistence.whenSynced;
	fill(project);
	await saved(persistence);
	await withProjects('readwrite', (store) => store.put(describe(id, project, Date.now())));
	await persistence.destroy();
	// Asks the browser not to clear the projects when space is short.
	navigator.storage?.persist?.().catch(() => {});
	return id;
}

/** Waits until what has been changed so far is in the database. */
async function saved(persistence: IndexeddbPersistence): Promise<void> {
	// Writes of one database are done in order, so a later one tells.
	await persistence.set('saved', Date.now());
}

export async function renameProject(id: string, name: string): Promise<void> {
	const opened = await openProject(id);
	if (!opened) return;
	opened.project.name = name;
	await opened.close();
}

export async function deleteProject(id: string): Promise<void> {
	await withProjects('readwrite', (store) => store.delete(id));
	await new Promise<void>((resolve) => {
		const request = indexedDB.deleteDatabase(documentName(id));
		// Blocked while another tab has it open; the browser deletes it then.
		request.onsuccess = request.onerror = request.onblocked = () => resolve();
	});
}

export interface OpenProject {
	project: Project;
	close(): Promise<void>;
}

/** Opens a project, saves its changes and shares them with other tabs. */
export async function openProject(id: string): Promise<OpenProject | null> {
	const entry = await withProjects<Entry | undefined>('readonly', (store) => store.get(id));
	if (!entry) return null;
	const project = new Project();
	const persistence = new IndexeddbPersistence(documentName(id), project.doc);
	await persistence.whenSynced;

	const channel = new BroadcastChannel(documentName(id));
	let timer: ReturnType<typeof setTimeout> | undefined;
	const updateEntry = async () => {
		clearTimeout(timer);
		timer = undefined;
		// Not if it was deleted in another tab.
		if (await withProjects('readonly', (store) => store.get(id))) {
			await withProjects('readwrite', (store) => store.put(describe(id, project, Date.now())));
		}
	};
	const onUpdate = (update: Uint8Array, origin: unknown) => {
		if (origin === channel || origin === persistence) return;
		channel.postMessage(update);
		timer ??= setTimeout(() => void updateEntry().catch(console.error), 1000);
	};
	channel.onmessage = ({ data }) => Y.applyUpdate(project.doc, data, channel);
	project.doc.on('update', onUpdate);
	return {
		project,
		async close() {
			project.doc.off('update', onUpdate);
			if (timer) await updateEntry();
			await saved(persistence);
			channel.close();
			await persistence.destroy();
			project.doc.destroy();
		}
	};
}
