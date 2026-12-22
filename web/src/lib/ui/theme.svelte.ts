import { getLocale, setLocale } from '../paraglide/runtime';

let dark = $state(document.documentElement.dataset.theme === 'dark');

export const theme = {
	get dark() {
		return dark;
	},
	toggle() {
		dark = !dark;
		document.documentElement.dataset.theme = dark ? 'dark' : 'light';
		try {
			localStorage.setItem('theme', dark ? 'dark' : 'light');
		} catch {
			// Then it holds until the page is left.
		}
	}
};

/** Reloads the page. */
export function toggleLanguage() {
	void setLocale(getLocale() === 'de' ? 'en' : 'de');
}
