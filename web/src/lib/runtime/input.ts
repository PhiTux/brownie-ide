// The runtime does not say when a program waits for input, and its recorder only
// records whole runs. The classes in web/jvm do more, and replace those of the
// runtime in every JVM of a session.

import { asset } from '$app/paths';
import type { Runtime } from './runtime';

const NAME = 'brownie-input.jar';
let jar: Promise<Uint8Array> | null = null;

function load(): Promise<Uint8Array> {
	jar ??= fetch(`${asset(`jvm/${NAME}`)}?v=2`).then(async (response) => {
		if (!response.ok) throw new Error(`${NAME}: ${response.status}`);
		return new Uint8Array(await response.arrayBuffer());
	});
	jar.catch(() => (jar = null));
	return jar;
}

export interface Waits {
	/** Until something is typed. */
	onInput(): void;
	/** In the debugger, until the user goes on. */
	onPause(): void;
}

/** The runtime for one session, which tells when its program waits. */
export async function tellingWaits(runtime: Runtime, { onInput, onPause }: Waits): Promise<Runtime> {
	const data = await load();
	return {
		launch: (options) =>
			runtime.launch({
				...options,
				// The runtime puts the libraries there.
				jvmOptions: [...options.jvmOptions, `--patch-module=browserjvm.session=/session/lib/${NAME}`],
				libraries: [...options.libraries, [NAME, data]],
				onMessage(message) {
					if (message.type === 'message' && message.text === '{"event":"waiting"}') onInput();
					else if (message.type === 'message' && message.text === '{"event":"paused"}') onPause();
					else options.onMessage(message);
				}
			})
	};
}
