// The runtime does not say when a program waits for input. A class of it is
// replaced by web/jvm, which does. Every JVM of a session starts with it.

import { asset } from '$app/paths';
import type { Runtime } from './runtime';

const NAME = 'brownie-input.jar';
let jar: Promise<Uint8Array> | null = null;

function load(): Promise<Uint8Array> {
	jar ??= fetch(`${asset(`jvm/${NAME}`)}?v=1`).then(async (response) => {
		if (!response.ok) throw new Error(`${NAME}: ${response.status}`);
		return new Uint8Array(await response.arrayBuffer());
	});
	jar.catch(() => (jar = null));
	return jar;
}

/** The runtime for one session. onwaiting: its program has to wait until something is typed. */
export async function tellingInput(runtime: Runtime, onwaiting: () => void): Promise<Runtime> {
	const data = await load();
	return {
		launch: (options) =>
			runtime.launch({
				...options,
				// The runtime puts the libraries there.
				jvmOptions: [...options.jvmOptions, `--patch-module=browserjvm.session=/session/lib/${NAME}`],
				libraries: [...options.libraries, [NAME, data]],
				onMessage: (message) => (message.type === 'message' && message.text === '{"event":"waiting"}' ? onwaiting() : options.onMessage(message))
			})
	};
}
