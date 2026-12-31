// The projects of an account, which are on the server.

import * as Y from 'yjs';
import { Project } from '../project/project';
import { deleteProject, openProject, summarize, type Summary } from '../project/store';
import { api, toBase64 } from './api';
import { summariesSaved } from './connection.svelte';

export interface ServerEntry {
	id: string;
	kind: 'private' | 'copy';
	name: string;
	changed: number;
	created: number;
	folder: string | null;
	summary: Partial<Summary>;
	/** For teachers, whose projects can all become tasks. */
	task: string | null;
	solution: string | null;
	/** The names of those that have got a copy as a task. */
	courses: string[];
}

export interface Folder {
	id: string;
	parent: string | null;
	name: string;
}

export async function listProjects(): Promise<{ folders: Folder[]; projects: ServerEntry[] }> {
	await summariesSaved();
	return api('GET', 'projects');
}

async function upload(project: Project, folder: string | null, course?: string): Promise<string> {
	const { id } = await api<{ id: string }>('POST', 'projects', {
		name: project.name,
		folder,
		course,
		summary: summarize(project),
		state: toBase64(Y.encodeStateAsUpdate(project.doc))
	});
	return id;
}

/** course: where a student begins it among the tasks, or a teacher makes it as a new task. The folder is one of the course then. */
export function createProject(fill: (project: Project) => void, folder: string | null = null, course?: string): Promise<string> {
	const project = new Project();
	fill(project);
	return upload(project, folder, course);
}

/** Moves a project from this browser into the account. */
export async function takeOver(id: string): Promise<void> {
	const opened = await openProject(id);
	if (!opened) return;
	try {
		await upload(opened.project, null);
	} finally {
		await opened.close();
	}
	await deleteProject(id);
}
