// How the app looks and speaks. This browser remembers it, and for users with
// an account their profile as well.

import { getLocale, localStorageKey, setLocale, type Locale } from '../paraglide/runtime';

export type Theme = 'light' | 'dark' | 'system';

const device = matchMedia('(prefers-color-scheme: dark)');

function stored(): Theme {
	try {
		const theme = localStorage.getItem('theme');
		return theme === 'light' || theme === 'dark' ? theme : 'system';
	} catch {
		return 'system';
	}
}
let choice = $state(stored());

// app.html does the same before the first paint.
const show = () => (document.documentElement.dataset.theme = choice === 'system' ? (device.matches ? 'dark' : 'light') : choice);
device.addEventListener('change', show);

export const theme = {
	get choice() {
		return choice;
	},
	set(theme: Theme) {
		choice = theme;
		show();
		try {
			if (theme === 'system') localStorage.removeItem('theme');
			else localStorage.setItem('theme', theme);
		} catch {
			// Then it holds until the page is left.
		}
	}
};

function scopesStored(): boolean {
	try {
		return localStorage.getItem('scopes') !== 'off';
	} catch {
		return true;
	}
}
let scopesShown = $state(scopesStored());

/** Whether the editor colours what is in the same braces. */
export const scopes = {
	get shown() {
		return scopesShown;
	},
	set(on: boolean) {
		scopesShown = on;
		try {
			if (on) localStorage.removeItem('scopes');
			else localStorage.setItem('scopes', 'off');
		} catch {
			// As above.
		}
	}
};

/** All texts are made when the page loads, so it is loaded again. */
export function setLanguage(language: Locale) {
	if (language === getLocale()) return;
	void setLocale(language, { reload: false });
	try {
		// If the browser doesn't remember it, that would go on for ever.
		if (localStorage.getItem(localStorageKey) !== language) return;
	} catch {
		return;
	}
	// Not before what comes next, such as the way to another page after the login.
	setTimeout(() => location.reload());
}
