import { api } from './api';

export interface Share {
	project: string;
	name: string;
	/** The teacher, for the owner; the owner, for the teacher. */
	user: string;
	person: string;
	/** open: the teacher is there without a share, as after the working time. */
	state: 'asked' | 'active' | 'open';
	until: number | null;
	minutes: number | null;
	present: boolean;
}

/** Who may look into which project, always up to date. */
class Sharing {
	/** Of the user's own projects. */
	owned = $state.raw<Share[]>([]);
	/** Projects of others that the user may open, or has asked for. */
	given = $state.raw<Share[]>([]);
	#listeners = new Set<() => void>();

	/** Keeps in touch with the server until the returned function is called. */
	start(): () => void {
		let stopped = false;
		let socket: WebSocket;
		let timer: ReturnType<typeof setTimeout>;
		let wait = 1000;
		const url = new URL('api/live', document.baseURI);
		url.protocol = url.protocol.replace('http', 'ws');
		const connect = () => {
			socket = new WebSocket(url);
			// Something may have happened while there was no connection.
			socket.onopen = () => {
				wait = 1000;
				void this.refresh();
			};
			socket.onmessage = () => void this.refresh();
			socket.onclose = () => {
				if (stopped) return;
				timer = setTimeout(connect, wait);
				wait = Math.min(wait * 2, 30_000);
			};
		};
		connect();
		return () => {
			stopped = true;
			clearTimeout(timer);
			socket.close();
			this.owned = this.given = [];
		};
	}

	async refresh(): Promise<void> {
		try {
			const { owned, given } = await api<{ owned: Share[]; given: Share[] }>('GET', 'shares');
			Object.assign(this, { owned, given });
		} catch {
			return; // the next connection asks again
		}
		for (const listener of this.#listeners) listener();
	}

	/** Runs whenever something has changed. */
	listen(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	async allow(share: Share) {
		await api('PUT', `projects/${share.project}/shares/${share.user}`, { allow: true });
		await this.refresh();
	}
	async invite(project: string, user: string, minutes: number | null) {
		await api('PUT', `projects/${project}/shares/${user}`, { minutes });
		await this.refresh();
	}
	async end(project: string, teacher: string) {
		await api('DELETE', `projects/${project}/shares/${teacher}`);
		await this.refresh();
	}
}

export const sharing = new Sharing();
