// Plays what SDL mixes in the worker. The samples do not go through the page,
// which may be busy, but straight to the browser's thread for sound.

import { AUDIO_RATE, Ring } from './shared';

const processor = `
registerProcessor('brownie', class extends AudioWorkletProcessor {
	constructor({ processorOptions: { buffer } }) {
		super();
		this.at = new Int32Array(buffer, 0, 2);
		this.samples = new Float32Array(buffer, 8);
		this.port.onmessage = () => (this.ended = true);
	}
	process(_, [[left, right]]) {
		const { at, samples } = this;
		const size = samples.length;
		let from = Atomics.load(at, 0) / 4;
		const to = Atomics.load(at, 1) / 4;
		for (let i = 0; i < left.length && from !== to; i++) {
			left[i] = samples[from];
			if (right) right[i] = samples[from + 1];
			from = (from + 2) % size;
		}
		Atomics.store(at, 0, from * 4);
		return !this.ended;
	}
});`;

export class Speaker {
	#context: AudioContext | null = null;
	#ready: Promise<unknown> = Promise.resolve();
	#node: AudioWorkletNode | null = null;
	#timer: ReturnType<typeof setInterval> | undefined;

	play(buffer: SharedArrayBuffer) {
		this.stop();
		if (!this.#context) {
			this.#context = new AudioContext({ sampleRate: AUDIO_RATE });
			const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
			this.#ready = this.#context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
		}
		const context = this.#context;
		void context.resume().catch(() => {});
		// Where a browser allows no sound, music has to go on nevertheless.
		const ring = new Ring(buffer);
		this.#timer = setInterval(() => {
			if (context.state !== 'running' || !this.#node) ring.read(Math.min(ring.used, Math.round(AUDIO_RATE / 20) * 8));
		}, 50);
		const timer = this.#timer;
		this.#ready.then(
			() => {
				if (timer !== this.#timer) return;
				this.#node = new AudioWorkletNode(context, 'brownie', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { buffer } });
				this.#node.connect(context.destination);
			},
			(error) => console.warn(error)
		);
	}

	stop() {
		clearInterval(this.#timer);
		this.#timer = undefined;
		this.#node?.port.postMessage('end');
		this.#node?.disconnect();
		this.#node = null;
	}

	close() {
		this.stop();
		void this.#context?.close();
		this.#context = null;
	}
}
