// Downloads Python (Pyodide, pyodide.org) to static/python: itself, the
// packages that every project may need, and tools of the editor.
// python.lock.json says which files these are.
//
//   node scripts/python.mjs               download what is missing
//   node scripts/python.mjs --update      note the checksums of the files, after a new version was entered
//   BROWNIE_PYTHON=<dir> node scripts/…   take the files from a directory

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockFile = join(web, 'python.lock.json');
const target = join(web, 'static', 'python');
const update = process.argv.includes('--update');
const lock = JSON.parse(await readFile(lockFile, 'utf8'));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function get(source) {
	const directory = process.env.BROWNIE_PYTHON;
	const local = directory && (await readFile(join(directory, basename(source))).catch(() => null));
	if (local) return local;
	const url = source.includes('://') ? source : lock.url + source;
	const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
	if (!response.ok) throw new Error(`${url}: ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

await mkdir(target, { recursive: true });
const failed = [];
const sizes = {};
await Promise.all(
	Object.entries(lock.files).map(async ([source, expected]) => {
		const name = basename(source);
		const path = join(target, name);
		const present = await readFile(path).catch(() => null);
		if (present && sha256(present) === expected) return void (sizes[name] = present.length);
		const data = await get(source);
		const actual = sha256(data);
		if (update) lock.files[source] = actual;
		else if (actual !== expected) return failed.push(name);
		sizes[name] = data.length;
		await writeFile(path, data);
		console.log(`${name}: ${(data.length / 1e6).toFixed(1)} MB`);
	})
);
if (failed.length) {
	console.error(`Not the version in python.lock.json: ${failed.join(', ')}.`);
	process.exit(1);
}
// Of a version before.
for (const name of await readdir(target)) if (!(name in sizes) && name !== 'files.json') await rm(join(target, name));
if (update) await writeFile(lockFile, JSON.stringify(lock, null, '\t') + '\n');
await writeFile(join(target, 'files.json'), JSON.stringify({ files: Object.fromEntries(Object.entries(sizes).sort()) }) + '\n');
// Part of each URL, so that browsers can keep the files until they change.
const id = sha256(JSON.stringify(lock.files)).slice(0, 12);
await writeFile(join(web, 'src/lib/python/version.json'), JSON.stringify({ id, packages: lock.url }) + '\n');
