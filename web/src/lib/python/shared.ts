// Memory that the page and Python's worker share. A program keeps the worker
// busy for as long as it runs, so messages would not get to it.

const HEAD = 8;

/** Bytes from one side to the other. One side only writes, the other only reads. */
export class Ring {
	readonly #at: Int32Array;
	readonly #bytes: Uint8Array;
	constructor(readonly buffer: SharedArrayBuffer) {
		this.#at = new Int32Array(buffer, 0, 2); // read, written
		this.#bytes = new Uint8Array(buffer, HEAD);
	}
	static of(size: number): Ring {
		return new Ring(new SharedArrayBuffer(HEAD + size));
	}

	get used(): number {
		const used = Atomics.load(this.#at, 1) - Atomics.load(this.#at, 0);
		return used < 0 ? used + this.#bytes.length : used;
	}
	get free(): number {
		return this.#bytes.length - 1 - this.used;
	}

	/** All of it or nothing. */
	write(data: Uint8Array): boolean {
		if (data.length > this.free) return false;
		const size = this.#bytes.length;
		const from = Atomics.load(this.#at, 1);
		const first = Math.min(data.length, size - from);
		this.#bytes.set(data.subarray(0, first), from);
		this.#bytes.set(data.subarray(first), 0);
		Atomics.store(this.#at, 1, (from + data.length) % size);
		return true;
	}

	read(count = this.used): Uint8Array<ArrayBuffer> {
		const size = this.#bytes.length;
		const from = Atomics.load(this.#at, 0);
		const result = new Uint8Array(count);
		const first = Math.min(count, size - from);
		result.set(this.#bytes.subarray(from, from + first));
		result.set(this.#bytes.subarray(0, count - first), first);
		Atomics.store(this.#at, 0, (from + count) % size);
		return result;
	}

	clear() {
		Atomics.store(this.#at, 0, Atomics.load(this.#at, 1));
	}
}

/** Whole messages: their kind, their length and their bytes. */
export class Messages {
	constructor(readonly ring: Ring) {}
	write(kind: number, data: Uint8Array): boolean {
		const message = new Uint8Array(5 + data.length);
		message[0] = kind;
		new DataView(message.buffer).setUint32(1, data.length);
		message.set(data, 5);
		return this.ring.write(message);
	}
	*read(): Generator<{ kind: number; data: Uint8Array<ArrayBuffer> }> {
		while (this.ring.used >= 5) {
			const head = this.ring.read(5);
			yield { kind: head[0], data: this.ring.read(new DataView(head.buffer).getUint32(1)) };
		}
	}
}

/** What the user does to a window. Places are pixels of the program. */
export type WindowEvent =
	| { type: 'mousemove' | 'mousedown' | 'mouseup' | 'mouseenter' | 'mouseleave'; x: number; y: number; button: number; buttons: number; dx?: number; dy?: number; keys: number }
	/** In pixels; what turns a wheel by one step moves by 100. */
	| { type: 'wheel'; dx: number; dy: number; x: number; y: number; keys: number }
	| { type: 'keydown' | 'keyup'; key: string; code: string; keyCode: number; location: number; repeat: boolean; keys: number }
	| { type: 'focus' | 'blur' | 'quit' };

/** The kinds of messages in Shared.input. */
export const INPUT = { event: 1, line: 2, end: 3, debug: 4 };

/** What the page wants of a program that is looked at while it runs. */
export type DebugWish =
	/** The answer comes as that to the request with this id. */
	| { step: number; id: number }
	/** On, until no more functions than these are active, or to the next point. */
	| { go: number }
	/** Lines by file, and whether the program waits there. */
	| { points: Record<string, number[]>; live: boolean };

/** Sound: samples of two channels, one after the other, as SDL makes them. */
export const AUDIO_RATE = 44100;

export interface Shared {
	/** Changes with each thing that a waiting worker may be waiting for. */
	signal: Int32Array;
	/** 2 stops the program, as Ctrl+C does. */
	interrupt: Uint8Array;
	output: SharedArrayBuffer;
	input: SharedArrayBuffer;
	audio: SharedArrayBuffer;
}

export function createShared(): Shared {
	return {
		signal: new Int32Array(new SharedArrayBuffer(4)),
		interrupt: new Uint8Array(new SharedArrayBuffer(1)),
		output: Ring.of(1 << 18).buffer,
		input: Ring.of(1 << 18).buffer,
		// 0.4 s, of which only a part is used.
		audio: Ring.of(AUDIO_RATE * 0.4 * 8).buffer
	};
}

export function signal(shared: Shared) {
	Atomics.add(shared.signal, 0, 1);
	Atomics.notify(shared.signal, 0);
}

/**
 * What a window shows. The worker draws whenever it wants, the page looks at
 * it whenever it wants: with three pictures, neither has to wait.
 */
export class Picture {
	readonly #state: Int32Array; // the newest one, its number, the one that is looked at
	readonly #all: Uint8Array;
	readonly #size: number;
	constructor(
		readonly width: number,
		readonly height: number,
		readonly buffer = new SharedArrayBuffer(12 + 3 * 4 * width * height)
	) {
		this.#state = new Int32Array(buffer, 0, 3);
		this.#all = new Uint8Array(buffer, 12);
		this.#size = 4 * width * height;
	}
	get number(): number {
		return Atomics.load(this.#state, 1);
	}
	put(pixels: Uint8Array) {
		const taken = [Atomics.load(this.#state, 0), Atomics.load(this.#state, 2)];
		const free = [0, 1, 2].find((i) => !taken.includes(i))!;
		this.#all.set(pixels, free * this.#size);
		Atomics.store(this.#state, 0, free);
		Atomics.add(this.#state, 1, 1);
	}
	take(into: Uint8ClampedArray) {
		const newest = Atomics.load(this.#state, 0);
		Atomics.store(this.#state, 2, newest);
		into.set(this.#all.subarray(newest * this.#size, (newest + 1) * this.#size));
	}
}
