// The page that SDL, and with it pygame, expects around it. In a worker there
// is none, so this has just enough of one: a canvas, whose pixels go to the
// real page, listeners, which get what the user does there, and sound.

import { AUDIO_RATE, type WindowEvent } from './shared';

type Listener = (event: Record<string, unknown>) => void;

class Target {
	#listeners = new Map<string, Set<Listener>>();
	addEventListener(type: string, listener: Listener) {
		if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
		this.#listeners.get(type)!.add(listener);
	}
	removeEventListener(type: string, listener: Listener) {
		this.#listeners.get(type)?.delete(listener);
	}
	/** Whether the default action is still to happen. */
	send(type: string, fields: Record<string, unknown>): boolean {
		let wanted = true;
		const event = { type, target: this, timeStamp: performance.now(), preventDefault: () => (wanted = false), stopPropagation() {}, stopImmediatePropagation() {}, ...fields };
		for (const listener of [...(this.#listeners.get(type) ?? [])]) listener(event);
		return wanted;
	}
}

export interface ScreenHost {
	/** RGBA, only valid during the call. */
	picture(width: number, height: number, pixels: Uint8Array): void;
	cursor(name: string): void;
	/** How many samples (of each channel) are yet to be played. */
	queued(): number;
	/** Two channels, one after the other. */
	sound(samples: Float32Array): void;
	size: { width: number; height: number };
}

export interface Screen {
	canvas: object;
	send(event: WindowEvent): void;
	/** Makes sound for the near future, since nobody asks for it while a program runs. */
	pump(): void;
	/** Whether SDL is making sound. */
	readonly sounding: boolean;
}

/** Enough for a pause of a slow program, and not yet to be heard as late. */
const AHEAD = AUDIO_RATE * 0.12;

export function createScreen(host: ScreenHost): Screen {
	const page = globalThis as Record<string, any>;

	class Canvas extends Target {
		id = 'canvas';
		onwheel = null; // asked for before anything listens to it
		nodeName = 'CANVAS';
		width = 300;
		height = 150;
		style: Record<string, unknown> = new Proxy({} as Record<string, unknown>, {
			set: (style, name, value) => {
				style[name as string] = value;
				if (name === 'cursor') host.cursor(String(value));
				return true;
			}
		});
		getBoundingClientRect = () => ({ left: 0, top: 0, x: 0, y: 0, width: this.width, height: this.height, right: this.width, bottom: this.height });
		getContext = (kind: string) =>
			kind !== '2d'
				? null
				: {
						canvas: this,
						createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(4 * width * height) }),
						putImageData: ({ width, height, data }: ImageData) => void (this === canvas && host.picture(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength)))
					};
		// Cursors that a program draws are not shown.
		toDataURL = () => 'data:,';
		focus() {}
		requestPointerLock() {}
		requestFullscreen() {}
	}
	const canvas = new Canvas();

	const view = new Target() as Target & Record<string, unknown>;
	const document = Object.assign(new Target(), {
		body: Object.assign(new Target(), { style: {} }),
		documentElement: Object.assign(new Target(), { style: {} }),
		title: '',
		hidden: false,
		visibilityState: 'visible',
		styleSheets: [],
		fullscreenEnabled: false,
		createElement: (name: string) => (name === 'canvas' ? new Canvas() : Object.assign(new Target(), { style: {} })),
		getElementById: () => canvas,
		// Emscripten has numbers for these two.
		querySelector: (what: string | number) => (what === 1 ? document : what === 2 || what === '#window' ? view : canvas),
		hasFocus: () => true,
		exitPointerLock() {},
		exitFullscreen() {}
	});
	Object.assign(view, { innerWidth: host.size.width, innerHeight: host.size.height, devicePixelRatio: 1, document, scrollX: 0, scrollY: 0 });

	// ---- sound ----

	let ask: ((event: object) => void) | null = null;
	let length = 0;
	class AudioContext {
		sampleRate = AUDIO_RATE;
		state = 'running';
		destination = {};
		createScriptProcessor(size: number) {
			length = size;
			const node = {
				connect() {},
				disconnect() {
					if (ask === node.onaudioprocess) ask = null;
				},
				set onaudioprocess(listener: ((event: object) => void) | null) {
					ask = listener;
				},
				get onaudioprocess() {
					return ask;
				}
			};
			return node;
		}
		resume() {}
		close() {
			ask = null;
		}
	}

	Object.assign(page, { document, screen: { ...host.size, availWidth: host.size.width, availHeight: host.size.height, orientation: { type: 'landscape-primary', angle: 0 } }, devicePixelRatio: 1, innerWidth: host.size.width, innerHeight: host.size.height, scrollX: 0, scrollY: 0, AudioContext, matchMedia: () => new Target() });

	const keysOf = (keys: number) => ({ shiftKey: !!(keys & 1), ctrlKey: !!(keys & 2), altKey: !!(keys & 4), metaKey: !!(keys & 8), getModifierState: () => false });
	function pass(event: WindowEvent) {
		switch (event.type) {
			case 'focus':
			case 'blur':
				view.send(event.type, {});
				break;
			case 'keydown':
			case 'keyup': {
				const { type, keys, ...rest } = event;
				const fields = { ...rest, which: event.keyCode, charCode: 0, ...keysOf(keys) };
				// SDL listens at one of these, which one is a matter of its settings.
				const send = (type: string, fields: Record<string, unknown>) => [view, document, canvas].map((target) => target.send(type, fields)).every(Boolean);
				const wanted = send(type, fields);
				// Text comes with an event of its own.
				const character = [...event.key].length === 1 ? event.key.codePointAt(0)! : 0;
				if (type === 'keydown' && wanted && character && (!(keys & 10) || keys & 4)) send('keypress', { ...fields, charCode: character, keyCode: character, which: character });
				break;
			}
			case 'wheel':
				canvas.send('wheel', { deltaX: event.dx, deltaY: event.dy, deltaZ: 0, deltaMode: 0, clientX: event.x, clientY: event.y, screenX: event.x, screenY: event.y, button: 0, buttons: 0, movementX: 0, movementY: 0, ...keysOf(event.keys) });
				break;
			case 'quit':
				break;
			default: {
				const { type, x, y, button, buttons, dx = 0, dy = 0, keys } = event;
				const fields = { clientX: x, clientY: y, screenX: x, screenY: y, pageX: x, pageY: y, button, buttons, movementX: dx, movementY: dy, ...keysOf(keys) };
				// Released, the button counts also outside.
				(type === 'mouseup' ? document : canvas).send(type, fields);
			}
		}
	}

	return {
		canvas,
		get sounding() {
			return !!ask;
		},
		send(event) {
			// The listeners expect it. Not longer than that, since libraries take its presence for that of a page.
			page.window = view;
			try {
				pass(event);
			} finally {
				delete page.window;
			}
		},
		pump() {
			while (ask && host.queued() < Math.max(AHEAD, length)) {
				const channels = [new Float32Array(length), new Float32Array(length)];
				ask({ outputBuffer: { numberOfChannels: 2, getChannelData: (channel: number) => channels[channel] } });
				const samples = new Float32Array(2 * length);
				for (let i = 0; i < length; i++) {
					samples[2 * i] = channels[0][i];
					samples[2 * i + 1] = channels[1][i];
				}
				host.sound(samples);
			}
		}
	};
}
