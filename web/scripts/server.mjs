// Runs Brownie without Docker. Needs Go.
//
//   node scripts/server.mjs dev       the web app from its sources, and the server next to it,
//                                     over https, also for other devices in the network (iPads)
//   node scripts/server.mjs program   makes server/brownie, one file with everything in it

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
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

// A certificate for this computer by all its names. With mkcert the browsers
// here trust it (after `mkcert -install`), otherwise each asks once.
function certificate() {
	const dir = join(web, '../data/certificate');
	const key = join(dir, 'key.pem');
	const cert = join(dir, 'cert.pem');
	const addresses = Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a.address);
	const names = ['localhost', hostname(), '127.0.0.1', '::1', ...addresses].join(' ');
	const list = join(dir, 'names');
	if (existsSync(cert) && existsSync(list) && readFileSync(list, 'utf8') === names) return { key, cert };
	mkdirSync(dir, { recursive: true });
	const mkcert = spawnSync('mkcert', ['-key-file', key, '-cert-file', cert, ...names.split(' ')], { stdio: 'ignore' });
	if (mkcert.status !== 0) {
		const san = names.split(' ').map((n) => (/^[\d.]+$|:/.test(n) ? `IP:${n}` : `DNS:${n}`)).join(',');
		const openssl = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825', '-subj', '/CN=Brownie',
			'-addext', `subjectAltName=${san}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
		if (openssl.status !== 0) {
			console.error('Neither mkcert nor openssl could make a certificate, so the app is served over http.');
			return undefined;
		}
	}
	writeFileSync(list, names);
	return { key, cert };
}

run(process.execPath, ['scripts/runtime.mjs'], { cwd: web });
if (process.argv[2] === 'program') {
	run(process.execPath, [vite, 'build'], { cwd: web });
	const www = join(server, 'www');
	for (const name of readdirSync(www)) if (name !== '.gitkeep') rmSync(join(www, name), { recursive: true });
	cpSync(join(web, 'build'), www, { recursive: true });
	console.log(`\nReady: ${build('brownie')}`);
} else {
	const https = certificate();
	const env = https ? { ...process.env, BROWNIE_KEY: https.key, BROWNIE_CERT: https.cert } : process.env;
	const children = [
		spawn(build('brownie-dev'), ['-api', '-addr', 'localhost:8080', '-data', join(web, '../data')], { stdio: 'inherit' }),
		spawn(process.execPath, [vite, 'dev'], { cwd: web, stdio: 'inherit', env })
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
