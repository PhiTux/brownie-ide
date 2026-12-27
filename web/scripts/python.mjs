// Downloads Python (Pyodide, pyodide.org) to static/python: itself, the
// packages that every project may need, and tools of the editor. tkinter,
// which it lacks, comes from tk/tkinter.zip.
// python.lock.json says which files these are.
//
//   node scripts/python.mjs               download what is missing
//   node scripts/python.mjs --update      note the checksums of the files, after a new version was entered
//   BROWNIE_PYTHON=<dir> node scripts/…   take the files from a directory

import { unzipSync, zipSync } from 'fflate';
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
// The build of pygame for browsers leaves out what editors need to know of it.
// Another build has it: only those files are taken.
for (const [source, expected] of Object.entries(lock.stubs)) {
	const name = `${basename(source).split('-').slice(0, 2).join('-')}-stubs.zip`;
	const path = join(target, name);
	const present = await readFile(path).catch(() => null);
	if (present) {
		sizes[name] = present.length;
		continue;
	}
	const wheel = await get(source);
	const actual = sha256(wheel);
	if (update) lock.stubs[source] = actual;
	else if (actual !== expected) {
		failed.push(name);
		continue;
	}
	const files = unzipSync(wheel, { filter: ({ name }) => /^pygame\/.*\.pyi$|\/(LICENSE|LGPL)[^/]*$/i.test(name) });
	const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, data]) => [path.replace(/^[^/]+/, 'pygame-stubs'), data])), { mtime: '2020-01-01' });
	sizes[name] = zip.length;
	await writeFile(path, zip);
	console.log(`${name}: ${(zip.length / 1e6).toFixed(1)} MB`);
}
// Built from web/tk, see there.
const tkinter = await readFile(join(web, 'tk', 'tkinter.zip'));
sizes['tkinter.zip'] = tkinter.length;
await writeFile(join(target, 'tkinter.zip'), tkinter);
if (failed.length) {
	console.error(`Not the version in python.lock.json: ${failed.join(', ')}.`);
	process.exit(1);
}
// Of a version before.
for (const name of await readdir(target)) if (!(name in sizes) && name !== 'files.json') await rm(join(target, name));
if (update) await writeFile(lockFile, JSON.stringify(lock, null, '\t') + '\n');
await writeFile(join(target, 'files.json'), JSON.stringify({ source: lock.url, files: Object.fromEntries(Object.entries(sizes).sort()) }) + '\n');
// Part of each URL, so that browsers can keep the files until they change.
const id = sha256(JSON.stringify([lock.files, lock.stubs, sha256(tkinter)])).slice(0, 12);
await writeFile(join(web, 'src/lib/python/version.json'), JSON.stringify({ id, packages: lock.url }) + '\n');
