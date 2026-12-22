import { api, ApiError } from './api';

export interface User {
	id: string;
	login: string;
	name: string;
	role: 'admin' | 'teacher' | 'student';
	admin: boolean;
	disabled: boolean;
	/** Has a password that somebody else has set. */
	temporary: boolean;
	seen: number;
}

/** Who uses the app. Without a server, or without logging in, nobody. */
class Account {
	/** Whether the first answer of the server is there. */
	ready = $state(false);
	server = $state(false);
	/** There are no accounts yet. */
	setup = $state(false);
	school = $state('');
	user = $state.raw<User | null>(null);
	readonly isTeacher = $derived(this.user?.role === 'teacher');
	readonly isStaff = $derived(this.isTeacher || !!this.user?.admin);

	async refresh(): Promise<void> {
		if (__ACCOUNTS__) {
			try {
				const { user, setup, school } = await api<{ user: User | null; setup: boolean; school: string }>('GET', 'me');
				Object.assign(this, { server: true, user, setup, school });
			} catch (error) {
				// Only files, or a server without accounts.
				if (!(error instanceof ApiError)) throw error;
			}
		}
		this.ready = true;
	}

	async logIn(login: string, password: string, stay: boolean): Promise<void> {
		await api('POST', 'login', { login, password, stay });
		await this.refresh();
	}

	async logOut(): Promise<void> {
		await api('POST', 'logout');
		this.user = null;
		location.hash = '#/';
	}
}

export const account = new Account();
