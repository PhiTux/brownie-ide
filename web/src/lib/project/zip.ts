import { unzip, zip } from 'fflate';

export type Files = Map<string, Uint8Array>;

export class ZipError extends Error {
	constructor(readonly code: 'invalid' | 'too-large') {
		super(code);
	}
}

export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_FILES = 5000;

/** Reads the files of a ZIP. Paths that lead out of it are left out. */
export async function readZip(data: Uint8Array): Promise<Files> {
	let bytes = 0;
	let count = 0;
	let tooLarge = false;
	const readable = withoutUtf8Flags(data);
	const entries = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
		unzip(
			readable,
			{
				filter: (file) => {
					bytes += file.originalSize;
					tooLarge ||= bytes > MAX_BYTES || ++count > MAX_FILES;
					return !tooLarge && !file.name.endsWith('/');
				}
			},
			(error, result) => (error ? reject(new ZipError('invalid')) : resolve(result))
		);
	});
	if (tooLarge) throw new ZipError('too-large');
	const files: Files = new Map();
	for (const [name, content] of Object.entries(entries)) {
		const path = decodeName(name).replaceAll('\\', '/').replace(/^\.\//, '').normalize('NFC');
		if (!isSafePath(path)) continue;
		files.set(path, content);
	}
	return files;
}

export function writeZip(files: Files): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		zip(Object.fromEntries(files), (error, data) => (error ? reject(error) : resolve(data)));
	});
}

export function isSafePath(path: string): boolean {
	return path !== '' && !path.startsWith('/') && !/^[a-z]:/i.test(path) && !path.split('/').some((p) => p === '' || p === '.' || p === '..');
}

// The upper half of code page 850, which Windows uses for names in ZIPs
// without saying so. For the letters of German it equals code page 437.
const CP850 =
	'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0';

/**
 * Without the flag for UTF-8, fflate maps each byte of a name to the character
 * with the same number. So all flags are cleared to get at the bytes: they are
 * UTF-8 (declared, or from macOS) or an old Windows code page.
 */
function withoutUtf8Flags(data: Uint8Array): Uint8Array {
	const copy = data.slice();
	const view = new DataView(copy.buffer);
	let end = copy.length - 22;
	while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) throw new ZipError('invalid');
	let at = view.getUint32(end + 16, true);
	while (at + 46 <= end && view.getUint32(at, true) === 0x02014b50) {
		view.setUint16(at + 8, view.getUint16(at + 8, true) & ~2048, true);
		at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return copy;
}

function decodeName(name: string): string {
	const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0));
	return strictUtf8(bytes) ?? Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : CP850[b - 128])).join('');
}

/** Text in UTF-8, or in the Windows encoding of old projects. */
export function decodeText(bytes: Uint8Array): string {
	const text = strictUtf8(bytes) ?? new TextDecoder('windows-1252').decode(bytes);
	return text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

export function strictUtf8(bytes: Uint8Array): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
}
