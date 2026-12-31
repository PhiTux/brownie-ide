import { tick } from 'svelte';
import { writeSyncStep1 } from 'y-protocols/sync';
import type { Awareness } from 'y-protocols/awareness';
import { createEncoder, toUint8Array, writeVarUint } from 'lib0/encoding';
import { WebsocketProvider } from 'y-websocket';
import { Project } from '../project/project';
import { summarize } from '../project/store';
import { api, ApiError } from './api';
import { account } from './user.svelte';

export interface ProjectInfo {
	id: string;
	/** template: what a course has as a task, a copy of a private project. */
	kind: 'private' | 'template' | 'solution' | 'copy';
	name: string;
	/** Of a copy, or of what the user teaches with. */
	task: string | null;
	/** The project that this is the solution of. */
	project: string | null;
	solution: string | null;
	/** The name of the owner. */
	owner: string;
	/** Whether the owner is one. */
	student: boolean;
	/** The one whose task it is, or belongs to, or where a student has begun it. */
	course: string | null;
	mine: boolean;
	mayWrite: boolean;
	/** Of a private project: the courses that have a copy as a task. project: that copy, if the user may open it. */
	tasks: { id: string; name: string; year: string; project: string | null }[];
}

/** What the lists show about projects that were just left is on its way. */
const summaries = new Set<Promise<unknown>>();
export async function summariesSaved(): Promise<void> {
	await tick(); // The project may be closed only after the list has begun to load.
	await Promise.all(summaries);
}

/** How others see the cursor of the user. White text is readable on all of these. */
const COLORS = ['#1f47d6', '#b3261e', '#0e6b5c', '#7a3ea8', '#a04a00', '#9a2b6b'];
function introduce(name: string) {
	const sum = [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 0);
	const color = COLORS[sum % COLORS.length];
	return { name, color, colorLight: color + '40' };
}

const SYNC = 0;
const STEP_2 = 1;

/**
 * An open project of the server. Changes go there while typing, and those of
 * others come back.
 */
export class Connection {
	readonly project = new Project();
	info = $state.raw<ProjectInfo>()!;
	/** closed: the server does not let us in any more. */
	state = $state<'connecting' | 'connected' | 'closed'>('connecting');
	/** The server answers, but the network lets no WebSocket through. */
	blocked = $state(false);
	/** Whether there are changes that the server may not have. */
	pending = $state(false);

	#provider: WebsocketProvider;
	#waiting: ((answered: boolean) => void)[] = [];
	#timers: { save?: ReturnType<typeof setTimeout>; summary?: ReturnType<typeof setTimeout>; watch?: ReturnType<typeof setTimeout> } = {};
	#synced = Promise.withResolvers<void>();

	private constructor(readonly id: string) {
		const url = new URL('api/sync', document.baseURI);
		url.protocol = url.protocol.replace('http', 'ws');
		this.#provider = new WebsocketProvider(url.href, id, this.project.doc, { connect: false, disableBc: true, maxBackoffTime: 5000 });
		const provider = this.#provider;
		const read = provider.messageHandlers[SYNC];
		provider.messageHandlers[SYNC] = (encoder, decoder, ...rest) => {
			const type = decoder.arr[decoder.pos];
			read(encoder, decoder, ...rest);
			if (type === STEP_2) this.#answer(true);
		};
		provider.on('sync', (synced) => {
			if (!synced) return;
			this.state = 'connected';
			this.blocked = false;
			clearTimeout(this.#timers.watch);
			this.#timers.watch = undefined;
			this.#synced.resolve();
			// What was written meanwhile has been sent along.
			if (this.pending) void this.flush();
		});
		provider.on('connection-close', () => {
			this.#answer(false);
			if (this.state === 'closed') return;
			this.state = 'connecting';
			void this.#ask();
			this.#watch();
		});
		provider.on('closed', () => this.#end());
		this.project.doc.on('update', this.#onUpdate);
	}

	/** early: gets the connection before it is there. */
	static async open(id: string, early: (connection: Connection) => void): Promise<Connection> {
		const connection = new Connection(id);
		early(connection);
		connection.info = await api<ProjectInfo>('GET', `projects/${id}`);
		if (connection.state === 'closed') throw new ApiError('not-found');
		connection.awareness.setLocalStateField('user', introduce(account.user?.name ?? ''));
		connection.#provider.connect();
		connection.#watch();
		await connection.#synced.promise;
		return connection;
	}

	get awareness(): Awareness {
		return this.#provider.awareness;
	}

	/** Finds out why there is no connection. While the server only starts again, it takes less than two rounds. */
	#watch(answers = 0) {
		if (answers === 0 && this.#timers.watch) return;
		this.#timers.watch = setTimeout(async () => {
			if (this.#provider.wsconnected) answers = 0;
			else {
				const reached = await api('GET', `projects/${this.id}`).then(
					() => true,
					() => false
				);
				answers = reached ? answers + 1 : 0;
			}
			if (this.state === 'closed' || this.#provider.synced) return;
			this.blocked = answers >= 2;
			this.#timers.watch = undefined;
			this.#watch(answers);
		}, 6000);
	}

	/** Whether we may still open it. A refused connection does not say why. */
	async #ask() {
		try {
			this.info = await api<ProjectInfo>('GET', `projects/${this.id}`);
		} catch (error) {
			if (error instanceof ApiError && ['not-found', 'login', 'denied', 'change-password'].includes(error.code)) this.#end(error);
		}
	}

	#end(reason: unknown = new ApiError('not-found')) {
		this.state = 'closed';
		this.pending = false;
		clearTimeout(this.#timers.watch);
		this.#provider.disconnect();
		this.#synced.promise.catch(() => {});
		this.#synced.reject(reason);
	}

	#answer(answered: boolean) {
		for (const resolve of this.#waiting.splice(0)) resolve(answered);
	}

	#onUpdate = (_: Uint8Array, origin: unknown) => {
		if (origin === this.#provider || this.state === 'closed') return;
		this.pending = true;
		clearTimeout(this.#timers.save);
		this.#timers.save = setTimeout(() => void this.flush(), 400);
		this.#timers.summary ??= setTimeout(() => this.#saveSummary(), 4000);
	};

	#saveSummary() {
		clearTimeout(this.#timers.summary);
		if (!this.#timers.summary) return;
		this.#timers.summary = undefined;
		const { project } = this;
		if (!this.info.mayWrite || this.state === 'closed') return;
		const sent = api('PUT', `projects/${this.id}/summary`, { name: project.name, summary: summarize(project) })
			.catch(console.warn)
			.finally(() => summaries.delete(sent));
		summaries.add(sent);
	}

	/** Waits until the server has everything written so far. False if there is no connection. */
	async flush(): Promise<boolean> {
		clearTimeout(this.#timers.save);
		const { ws, synced } = this.#provider;
		if (!synced || ws?.readyState !== WebSocket.OPEN) return false;
		this.pending = false;
		// It answers in order, so with this answer it has read what came before.
		const encoder = createEncoder();
		writeVarUint(encoder, SYNC);
		writeSyncStep1(encoder, this.project.doc);
		ws.send(toUint8Array(encoder));
		const done = await new Promise<boolean>((resolve) => this.#waiting.push(resolve));
		if (!done) this.pending = true;
		return done;
	}

	async close(): Promise<void> {
		this.#saveSummary();
		if (this.pending) await Promise.race([this.flush(), new Promise((resolve) => setTimeout(resolve, 2000))]);
		clearTimeout(this.#timers.save);
		clearTimeout(this.#timers.watch);
		this.project.doc.off('update', this.#onUpdate);
		this.state = 'closed';
		this.#provider.destroy();
		this.project.doc.destroy();
	}
}
