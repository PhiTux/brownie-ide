// Runs Brownie without Docker. Needs Go.
//
//   node scripts/server.mjs dev       the web app from its sources, and the server next to it,
//                                     over https, also for other devices in the network (iPads)
//   node scripts/server.mjs program   makes server/brownie, one file with everything in it

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const web = join(import.meta.dirname, '..');
const server = join(web, '../server');
const vite = join(web, 'node_modules/vite/bin/vite.js');

function run(command, args, options) {
	const { status, error } = spawnSync(command, args, { stdio: 'inherit', ...options });
	if (error?.code === 'ENOENT') console.error(`${command} is missing. Go is at https://go.dev/dl/.`);
	if (status !== 0) process.exit(status ?? 1);
}

function build(name) {
	const windows = (process.env.GOOS ?? process.platform).startsWith('win');
	const file = join(server, windows ? `${name}.exe` : name);
	run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', file, '.'], { cwd: server, env: { ...process.env, CGO_ENABLED: '0' } });
	return file;
}

for (const script of ['scripts/runtime.mjs', 'scripts/python.mjs']) run(process.execPath, [script], { cwd: web });
if (process.argv[2] === 'program') {
	run(process.execPath, [vite, 'build'], { cwd: web });
	const www = join(server, 'www');
	for (const name of readdirSync(www)) if (name !== '.gitkeep') rmSync(join(www, name), { recursive: true });
	cpSync(join(web, 'build'), www, { recursive: true });
	console.log(`\nReady: ${build('brownie')}`);
} else {
	const children = [
		// -www only for the list of packages for Python.
		spawn(build('brownie-dev'), ['-api', '-www', join(web, 'static'), '-addr', 'localhost:8080', '-data', join(web, '../data')], { stdio: 'inherit' }),
		spawn(process.execPath, [vite, 'dev'], { cwd: web, stdio: 'inherit' })
	];
	const stop = () => children.forEach((child) => child.kill());
	for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
	// If one of the two ends, the other is of no use.
	for (const child of children) {
		child.on('exit', (code) => {
			process.exitCode ||= code ?? 0;
			stop();
		});
	}
}
