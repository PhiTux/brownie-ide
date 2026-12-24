/**
 * For every field that is not for logging in: password managers shall leave it
 * alone. Most of them don't care about autocomplete, but have a mark of their
 * own: 1Password, Bitwarden, LastPass, Proton Pass and Dashlane. KeePassXC has
 * none, but leaves out what has "search" in any attribute. Bitwarden heeds its
 * mark only if the user has said so, but never touches type="search": so that is
 * what fields are that it would take for a login, by words such as
 * "Benutzername" in the label.
 */
export const noFill = {
	autocomplete: 'off',
	'data-1p-ignore': 'true',
	'data-bwignore': 'true',
	'data-lpignore': 'true',
	'data-protonpass-ignore': 'true',
	'data-form-type': 'other',
	'data-like': 'search'
} as const;
