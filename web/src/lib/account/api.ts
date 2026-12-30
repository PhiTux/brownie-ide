import { m } from '../paraglide/messages';

/** An answer of the server that is not what was asked for. */
export class ApiError extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}

/** Asks the server. The body is sent as JSON, except for a file. The page is always at the root of the app, so the path is relative to it. */
export async function api<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
	let response: Response;
	try {
		response = await fetch(`api/${path}`, { method, ...(body === undefined ? {} : { ...(body instanceof Blob ? { body } : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) }) });
	} catch {
		throw new ApiError('offline');
	}
	const answer = await response.json().catch(() => null);
	if (!response.ok) throw new ApiError(answer?.error ?? (response.status >= 502 ? 'offline' : 'internal'));
	return answer as T;
}

/** What to tell the user about something that went wrong. */
export function explain(error: unknown): string {
	const code = error instanceof ApiError ? error.code : 'internal';
	const texts: Record<string, () => string> = {
		offline: m.error_offline,
		login: m.error_login,
		denied: m.error_denied,
		'not-found': m.error_not_found,
		'slow-down': m.error_slow_down,
		'login-wrong': m.error_login_wrong,
		'code-wrong': m.error_code_wrong,
		'password-short': m.error_password_short,
		'password-wrong': m.error_password_wrong,
		'password-same': m.error_password_same,
		'name-invalid': m.error_name_invalid,
		'login-invalid': m.error_login_invalid,
		'login-taken': m.error_login_taken,
		'last-admin': m.error_last_admin,
		'too-large': m.error_too_large,
		'not-pdf': m.error_not_pdf,
		'pdf-large': m.error_pdf_large,
		'too-many-files': m.error_too_many_files,
		'request-over': m.error_request_over,
		'only-teacher': m.error_only_teacher,
		'last-teacher': m.error_last_teacher,
		'note-changed': m.error_note_changed,
		'has-solution': m.error_has_solution,
		'is-task': m.error_is_task,
		'signin-off': m.error_signin_off,
		'signin-expired': m.error_signin_expired,
		'signin-denied': m.error_signin_denied,
		'signin-failed': m.error_signin_failed,
		'signin-role': m.error_signin_role,
		'signin-disabled': m.error_signin_disabled,
		'signin-other-account': m.error_signin_other_account,
		'signin-other-person': m.error_signin_other_person,
		'iserv-address': m.error_iserv_address,
		'iserv-unreachable': m.error_iserv_unreachable,
		'iserv-secret': m.error_iserv_secret,
		'ldap-address': m.error_ldap_address,
		'ldap-unreachable': m.error_ldap_unreachable,
		'ldap-certificate': m.error_ldap_certificate,
		'ldap-user': m.error_ldap_user,
		'ldap-encryption': m.error_ldap_encryption,
		'ldap-base': m.error_ldap_base,
		'ldap-empty': m.error_ldap_empty,
		'ldap-secret': m.error_ldap_secret,
		'ldap-attribute': m.error_ldap_attribute,
		'ldap-nobody': m.error_ldap_nobody,
		'ldap-expired': m.error_ldap_expired
	};
	if (!texts[code]) console.error(error);
	return (texts[code] ?? m.error_internal)();
}

export function toBase64(data: Uint8Array): string {
	let text = '';
	for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
	return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
	return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
