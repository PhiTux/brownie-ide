import { m } from '../paraglide/messages';
import type { Locale } from '../paraglide/runtime';
import { scopes, setLanguage, theme, type Theme } from '../ui/theme.svelte';
import { api, ApiError } from './api';

export type View = 'cards' | 'rows';
export type Sort = 'changed' | 'created' | 'name';

/** null: never chosen, so it is as this browser has it. */
interface Settings {
	theme: Theme | null;
	language: Locale | null;
	/** Whether the code is coloured by its braces. */
	scopes: boolean | null;
	/** How projects and tasks are listed. */
	view: View | null;
	sort: Sort | null;
	taskSort: Sort | null;
}

export type External = 'iserv' | 'ldap';
export const externalNames: Record<External, () => string> = { iserv: () => 'IServ', ldap: m.ldap_short };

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
	created: number;
	/** Without one, the account is only for logging in from elsewhere. */
	hasPassword: boolean;
	/** Where else one can log in for this account. */
	external: External[];
}

/** Who uses the app. Without a server, or without logging in, nobody. */
class Account {
	/** Whether the first answer of the server is there. */
	ready = $state(false);
	server = $state(false);
	/** There are no accounts yet. */
	setup = $state(false);
	school = $state('');
	/** Where one can log in besides the passwords of this server. */
	external = $state.raw<External[]>([]);
	user = $state.raw<User | null>(null);
	/** Whose tasks the user has looked at last. */
	course: string | null = null;
	/** The folder that was looked at last, there and among the user's projects, as FolderTree has it. */
	taskFolder: string | null = null;
	folder: string | null = null;
	/** How projects and tasks are listed. */
	view = $state<View>('rows');
	/** Of projects. */
	sort = $state<Sort>('changed');
	taskSort = $state<Sort>('created');
	readonly isTeacher = $derived(this.user?.role === 'teacher');
	readonly isStaff = $derived(this.isTeacher || !!this.user?.admin);

	async refresh(): Promise<void> {
		if (__ACCOUNTS__) {
			try {
				const { user, setup, school, external, course, taskFolder, folder, settings } = await api<{ user: User | null; setup: boolean; school: string; external: External[]; course: string | null; taskFolder: string | null; folder: string | null; settings: Settings | null }>('GET', 'me');
				Object.assign(this, { server: true, user, setup, school, external, course, taskFolder, folder, view: settings?.view ?? 'rows', sort: settings?.sort ?? 'changed', taskSort: settings?.taskSort ?? 'created' });
				if (settings?.theme) theme.set(settings.theme);
				if (settings && settings.scopes !== null) scopes.set(settings.scopes);
				if (settings?.language) setLanguage(settings.language);
			} catch (error) {
				// Only files, or a server without accounts.
				if (!(error instanceof ApiError)) throw error;
			}
		}
		this.ready = true;
	}

	chooseCourse(course: string, taskFolder = course === this.course ? this.taskFolder : null): void {
		if (course === this.course && taskFolder === this.taskFolder) return;
		Object.assign(this, { course, taskFolder });
		// Not worth a message: it is only where to begin the next time.
		api('PUT', 'me/course', { course, folder: taskFolder }).catch(() => {});
	}

	chooseFolder(folder: string | null): void {
		if (folder === this.folder) return;
		this.folder = folder;
		api('PUT', 'me/folder', { folder }).catch(() => {});
	}

	arrange(change: { view?: View; sort?: Sort; taskSort?: Sort }): void {
		Object.assign(this, change);
		void this.saveSettings(change);
	}

	/** Without an account, only this browser remembers them. */
	async saveSettings(change: Partial<Settings>): Promise<void> {
		// Without a connection they hold here, until the profile is loaded again.
		if (this.user) await api('PUT', 'me/settings', change).catch(() => {});
	}

	/** false: it is somebody from the school's directory who may have an account here already, see routes/connect. */
	async logIn(login: string, password: string, stay: boolean): Promise<boolean> {
		const { pending } = await api<{ pending?: boolean }>('POST', 'login', { login, password, stay });
		if (!pending) await this.refresh();
		return !pending;
	}

	async logOut(): Promise<void> {
		await api('POST', 'logout');
		this.user = null;
		location.hash = '#/';
	}
}

export const account = new Account();
