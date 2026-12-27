// A second Python that helps while one types. It is there only from the first
// change on, as it takes memory.

import type { PyodideAPI } from './pyodide';
import helpers from './py/brownie_help.py?raw';
import { loadTkinter, packagesWith, startPyodide, unpackPackages, type Place } from './start';

export type HelpRequest =
	| ({ type: 'start' } & Place)
	| { type: 'files'; changed: Record<string, string>; removed: string[]; imports: string[] }
	| { type: 'complete' | 'hint'; path: string; text: string; offset: number }
	| { type: 'describe'; path: string; text: string; offset: number; name: string }
	| { type: 'check'; path: string; text: string }
	| { type: 'format'; text: string };

let python: PyodideAPI;
let help: Record<string, any>;
const PROJECT = '/project/';

async function handle(request: HelpRequest): Promise<unknown> {
	switch (request.type) {
		case 'start': {
			python = await startPyodide(request);
			await unpackPackages(python, packagesWith(['jedi', 'autopep8', 'pycodestyle']));
			python.FS.writeFile('/lib/python3.14/site-packages/brownie_help.py', helpers);
			help = python.pyimport('brownie_help');
			return;
		}
		case 'files': {
			const { FS } = python;
			for (const path of request.removed) if (FS.analyzePath(PROJECT + path).exists) FS.unlink(PROJECT + path);
			for (const [path, text] of Object.entries(request.changed)) {
				const directory = path.slice(0, path.lastIndexOf('/') + 1);
				if (directory) FS.mkdirTree(PROJECT + directory);
				FS.writeFile(PROJECT + path, text);
			}
			if (request.imports.some((name) => /^(turtle|tkinter)\b/.test(name))) await loadTkinter(python);
			if (await unpackPackages(python, packagesWith(request.imports, true))) help.tidy();
			return;
		}
		case 'complete':
			return JSON.parse(help.complete(request.path, request.text, request.offset));
		case 'hint':
			return JSON.parse(help.hint(request.path, request.text, request.offset));
		case 'describe':
			return help.describe(request.path, request.text, request.offset, request.name);
		case 'check':
			return JSON.parse(help.check(request.path, request.text));
		case 'format':
			return help.format(request.text);
	}
}

let busy: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data: { id, request } }: MessageEvent<{ id: number; request: HelpRequest }>) => {
	busy = busy
		.then(() => handle(request))
		.then(
			(value) => postMessage({ id, value }),
			(error) => postMessage({ id, error: String(error) })
		);
};
