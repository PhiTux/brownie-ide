// Downloads the Java runtime to static/runtime. runtime.lock.json says which
// files belong to it; one with another checksum is refused.
//
//   node scripts/runtime.mjs               download what is missing
//   node scripts/runtime.mjs --update      take over the version now online
//   BROWNIE_RUNTIME=<dir> node scripts/…   take the files from a directory

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockFile = join(web, 'runtime.lock.json');
const target = join(web, 'static', 'runtime');
const update = process.argv.includes('--update');
const lock = JSON.parse(await readFile(lockFile, 'utf8'));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function get(name) {
	const directory = process.env.BROWNIE_RUNTIME;
	if (directory) return readFile(join(directory, name));
	const response = await fetch(lock.url + name, { signal: AbortSignal.timeout(300_000) });
	if (!response.ok) throw new Error(`${lock.url}${name}: ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

await mkdir(target, { recursive: true });
const failed = [];
await Promise.all(
	Object.entries(lock.files).map(async ([name, expected]) => {
		const path = join(target, name);
		const present = await readFile(path).catch(() => null);
		if (!update && present && sha256(present) === expected) return;
		const data = await get(name);
		const actual = sha256(data);
		if (update) lock.files[name] = actual;
		else if (actual !== expected) return failed.push(name);
		await writeFile(path, data);
		console.log(`${name}: ${(data.length / 1e6).toFixed(1)} MB`);
	})
);
if (failed.length) {
	console.error(
		`Not the version in runtime.lock.json: ${failed.join(', ')}.\n` +
			'If the runtime was updated on purpose, run "npm run runtime -- --update" and the tests.'
	);
	process.exit(1);
}
if (update) await writeFile(lockFile, JSON.stringify(lock, null, '\t') + '\n');
// Part of each URL, so that browsers can keep the files until they change.
const id = sha256(JSON.stringify(lock.files)).slice(0, 12);
await writeFile(join(web, 'src/lib/runtime/version.json'), JSON.stringify({ id }) + '\n');
