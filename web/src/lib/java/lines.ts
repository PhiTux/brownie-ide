// Which lines of the sources Java can stop at, from the class files.

/** By the path of the source, as its package and its name make it: "karten/Karte.java". */
export function codeLines(classFiles: Record<string, Uint8Array>): Map<string, number[]> {
	const found = new Map<string, Set<number>>();
	for (const [name, bytes] of Object.entries(classFiles)) {
		const { source, lines } = read(bytes);
		if (!source) continue;
		const path = name.includes('.') ? `${name.slice(0, name.lastIndexOf('.')).replaceAll('.', '/')}/${source}` : source;
		const all = found.get(path) ?? new Set();
		for (const line of lines) all.add(line);
		found.set(path, all);
	}
	return new Map([...found].map(([path, lines]) => [path, [...lines].sort((a, b) => a - b)]));
}

const UTF8 = 1;
/** How many bytes a constant takes, by its kind (JVMS 4.4). */
const SIZES: Record<number, number> = { 3: 4, 4: 4, 5: 8, 6: 8, 7: 2, 8: 2, 9: 4, 10: 4, 11: 4, 12: 4, 15: 3, 16: 2, 17: 4, 18: 4, 19: 2, 20: 2 };

function read(bytes: Uint8Array): { source: string | null; lines: number[] } {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = 8;
	const skip = (count: number) => (at += count);
	const short = () => view.getUint16((at += 2) - 2);
	const long = () => view.getUint32((at += 4) - 4);
	const texts = new Map<number, string>();
	for (let i = 1, count = short(); i < count; i++) {
		const kind = view.getUint8(at++);
		if (kind === UTF8) {
			const length = short();
			texts.set(i, new TextDecoder().decode(bytes.subarray(at, at + length)));
			at += length;
		} else {
			at += SIZES[kind];
			// These two count twice.
			if (kind === 5 || kind === 6) i++;
		}
	}
	at += 6;
	skip(2 * short()); // interfaces

	const lines: number[] = [];
	let source: string | null = null;
	/** Those of a class, a member or the code of a method. */
	function attributes(synthetic = false) {
		for (let left = short(); left > 0; left--) {
			const name = texts.get(short());
			const end = long() + at;
			if (name === 'SourceFile') source = texts.get(short()) ?? null;
			else if (name === 'Code' && !synthetic) {
				at += 4;
				skip(long());
				skip(8 * short()); // exceptions
				attributes();
			} else if (name === 'LineNumberTable') {
				for (let n = short(); n > 0; n--) {
					at += 2;
					lines.push(short());
				}
			}
			at = end;
		}
	}
	for (let kind = 0; kind < 2; kind++) {
		for (let left = short(); left > 0; left--) {
			const flags = short();
			at += 4;
			attributes((flags & 0x40) !== 0 && kind === 1); // bridges are not recorded
		}
	}
	attributes();
	return { source, lines };
}

/** The first line from here on that Java can stop at. */
export const lineFrom = (lines: number[], line: number): number | null => lines.find((other) => other >= line) ?? null;
