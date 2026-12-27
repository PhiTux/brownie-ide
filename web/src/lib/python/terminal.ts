// What a terminal makes of the text that programs print: some of it moves the
// cursor or sets a colour.

export interface Piece {
	text: string;
	/** Of the 16 usual colours. */
	color?: number;
	bold?: boolean;
	/** Where in the code an error message says that it was. */
	place?: { path: string; line: number };
}

const CONTROL = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_c]/g;
const CLEAR = /\x1b\[[23]J|\x1bc/g;

/** Where the text begins that is left after the screen was cleared for the last time. */
export function clearedAt(text: string): number {
	let at = 0;
	if (text.includes('\x1b')) for (const match of text.matchAll(CLEAR)) at = match.index + match[0].length;
	return at;
}

/** A line whose cursor goes back to write over what is there. */
function overwrite(line: string): string {
	const letters: string[] = [];
	let at = 0;
	for (const letter of line) {
		if (letter === '\r') at = 0;
		else if (letter === '\b') at = Math.max(0, at - 1);
		else letters[at++] = letter;
	}
	return letters.join('');
}

export function terminalText(text: string): Piece[] {
	if (/[\r\b]/.test(text)) {
		text = text
			.replaceAll('\r\n', '\n')
			.split('\n')
			.map((line) => (/[\r\b]/.test(line) ? overwrite(line.replace(CONTROL, '')) : line))
			.join('\n');
	}
	if (!/[\x07\x1b]/.test(text)) return [{ text }];
	const pieces: Piece[] = [];
	let style: Omit<Piece, 'text'> = {};
	let from = 0;
	const add = (to: number) => {
		const part = text.slice(from, to).replaceAll('\x07', '');
		if (part) pieces.push({ ...style, text: part });
	};
	for (const match of text.matchAll(CONTROL)) {
		add(match.index);
		from = match.index + match[0].length;
		if (match[2] !== 'm') continue;
		const codes = match[1].split(';').map(Number);
		for (let i = 0; i < codes.length; i++) {
			const code = codes[i];
			if (code === 0) style = {};
			else if (code === 1) style = { ...style, bold: true };
			else if (code === 22) style = { ...style, bold: false };
			else if (code >= 30 && code <= 37) style = { ...style, color: code - 30 };
			else if (code >= 90 && code <= 97) style = { ...style, color: code - 82 };
			else if (code === 39) style = { ...style, color: undefined };
			else if (code === 38 || code === 48) {
				// One of 256, or of red, green and blue: only the first 16 are shown.
				if (code === 38 && codes[i + 1] === 5 && codes[i + 2] < 16) style = { ...style, color: codes[i + 2] };
				i += codes[i + 1] === 5 ? 2 : 4;
			}
		}
	}
	add(text.length);
	return pieces;
}

/** Makes the places in an error message something to click on. */
export function withPlaces(pieces: Piece[], isFile: (path: string) => boolean): Piece[] {
	return pieces.flatMap((piece) => {
		const result: Piece[] = [];
		let from = 0;
		for (const match of piece.text.matchAll(/File "([^"\n]+)", line (\d+)/g)) {
			if (!isFile(match[1])) continue;
			if (match.index > from) result.push({ ...piece, text: piece.text.slice(from, match.index) });
			result.push({ ...piece, text: match[0], place: { path: match[1], line: Number(match[2]) } });
			from = match.index + match[0].length;
		}
		if (from < piece.text.length) result.push({ ...piece, text: piece.text.slice(from) });
		return result;
	});
}
