// What programs and Brownie have written, for both languages.

/** A line, or several of one kind, in the output. */
export interface OutputEntry {
	key: number;
	kind: 'out' | 'error' | 'call' | 'value' | 'info' | 'success' | 'input';
	text: string;
	/** Where the program has printed it. */
	fd?: 1 | 2;
	/** An object the user can put on the bench. */
	object?: { type: string; id: number };
	/** A place in the code the text is about. */
	place?: Place;
	/** When a program was started, which this entry tells. */
	started?: number;
}

export interface Place {
	path: string;
	line: number;
	column?: number;
}

const MAX_ENTRIES = 1000;
const MAX_TEXT = 200_000;

export class OutputLog {
	entries = $state.raw<OutputEntry[]>([]);
	#key = 0;
	#decoders = new Map<number, TextDecoder>();
	#pending: { fd: number; text: string }[] = [];

	/** What a program prints, which may be a lot in a short time. */
	add(fd: number, bytes: Uint8Array) {
		let decoder = this.#decoders.get(fd);
		if (!decoder) this.#decoders.set(fd, (decoder = new TextDecoder()));
		const text = decoder.decode(bytes, { stream: true });
		if (this.#pending.length === 0) setTimeout(() => this.flush(), 30);
		const last = this.#pending.at(-1);
		if (last?.fd === fd) last.text = (last.text + text).slice(-MAX_TEXT);
		else this.#pending.push({ fd, text });
	}

	flush() {
		const pending = this.#pending;
		if (pending.length === 0) return;
		this.#pending = [];
		const output = [...this.entries];
		for (const { fd, text } of pending) {
			const kind = fd === 2 ? 'error' : 'out';
			const last = output.at(-1);
			if (last && last.fd === fd) output[output.length - 1] = { ...last, text: (last.text + text).slice(-MAX_TEXT) };
			else output.push({ key: this.#key++, kind, text, fd: fd === 2 ? 2 : 1 });
		}
		this.entries = output.slice(-MAX_ENTRIES);
	}

	/** Returns the key of the new entry. */
	print(kind: OutputEntry['kind'], text: string, more: Pick<OutputEntry, 'object' | 'place' | 'started'> = {}): number {
		this.flush();
		this.entries = [...this.entries, { key: this.#key, kind, text, ...more }].slice(-MAX_ENTRIES);
		return this.#key++;
	}

	remove(key: number) {
		this.entries = this.entries.filter((entry) => entry.key !== key);
	}

	clear() {
		this.#pending = [];
		this.entries = [];
	}
}
