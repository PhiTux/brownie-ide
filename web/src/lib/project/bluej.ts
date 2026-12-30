// Projects as files. Those of BlueJ: a directory with sources and a package.bluej, which holds
// the places of the classes in the diagram. Anything in package.bluej that
// means nothing here is kept and written back.

import { analyse, arrows, className, type SourceInfo } from '../java/source';
import { EXTENSIONS, type Language } from './language';
import { formatProperties, parseProperties, type Properties } from './properties';
import { decodeText, strictUtf8, type Files } from './zip';

export interface Position {
	x: number;
	y: number;
}

export interface Imported {
	language: Language;
	name: string | null;
	/** Text files, those with code among them. */
	texts: Map<string, string>;
	binaries: Map<string, Uint8Array>;
	positions: Map<string, Position>;
	/** The package.bluej of each directory, "" for the project's own. */
	packages: Map<string, Properties>;
	/** Files that can't be used in a browser, such as DLLs. */
	unusable: string[];
}

export class ImportError extends Error {
	constructor(readonly code: 'no-sources' | 'only-task' | 'text-too-long') {
		super(code);
	}
}

const JUNK = /(^|\/)(__MACOSX|\.git|\.svn|\.idea|\.vscode|__pycache__|\.venv|venv|\.ipynb_checkpoints|\.pytest_cache|\.mypy_cache)\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\._[^/]*|bluej\.pkh|package\.bluej~|.*\.(class|ctxt|java~|py[co]))$/i;
const TEXT = /\.(java|pyi?|txt|md|rst|csv|tsv|json|xml|svg|html?|css|js|sql|properties|ini|cfg|toml|yml|yaml|log)$/i;
const NATIVE = /\.(dll|so|dylib|jnilib|pyd)$/i;
const PACKAGE_FILE = /(^|\/)(package\.bluej|bluej\.pkg)$/;

/** What a file is by its name; the content of a renamed one has to stay of the same sort. */
export function sortOf(path: string): 'source' | 'text' | 'library' | 'binary' | 'none' {
	if (JUNK.test(path) || NATIVE.test(path) || PACKAGE_FILE.test(path)) return 'none';
	if (/\.(java|py)$/i.test(path)) return 'source';
	return TEXT.test(path) ? 'text' : /\.jar$/i.test(path) ? 'library' : 'binary';
}

/** any: also without a source, for what belongs to a task. */
export function importFiles(files: Files, any = false): Imported {
	const root = findRoot([...files.keys()].filter((path) => !JUNK.test(path)));
	const result = readFiles(files, root);
	if (!any && !hasSources(result)) throw new ImportError('no-sources');
	return result;
}

/** What a file says, or null if it is no text. guess: also of other files than those with a usual name. */
export function readText(path: string, data: Uint8Array, guess = false): string | null {
	if (TEXT.test(path)) return decodeText(data);
	if (!guess || data.length > 500_000 || data.includes(0) || /\.(jar|zip|png|jpe?g|gif|bmp|webp|ico|wav|mp3|ogg|ttf|otf|pdf|npy|pkl|pickle|db|sqlite3?)$/i.test(path)) return null;
	return strictUtf8(data)?.replaceAll('\r\n', '\n') ?? null;
}

const isSource = (path: string) => /\.(java|py)$/.test(path);
export const hasSources = ({ texts }: Pick<Imported, 'texts'>) => [...texts.keys()].some(isSource);
/** A project in Java may well have a script in Python with it. */
const languageOf = (paths: string[]): Language => (paths.some((path) => path.endsWith('.py')) && !paths.some((path) => path.endsWith('.java')) ? 'python' : 'java');

/** Sorts the files of a project out, which are in the directory root. */
export function readFiles(files: Files, root = ''): Imported {
	const paths = [...files.keys()].filter((path) => !JUNK.test(path));
	const result: Imported = {
		language: languageOf(paths),
		name: root.split('/').at(-2) ?? null,
		texts: new Map(),
		binaries: new Map(),
		positions: new Map(),
		packages: new Map(),
		unusable: []
	};
	for (const full of paths) {
		if (!full.startsWith(root)) continue;
		const path = full.slice(root.length);
		const data = files.get(full)!;
		if (PACKAGE_FILE.test(path)) {
			const directory = path.slice(0, path.lastIndexOf('/') + 1);
			// bluej.pkg is the name from before BlueJ 3; package.bluej wins.
			if (path.endsWith('.pkg') && result.packages.has(directory)) continue;
			result.packages.set(directory, parseProperties(new TextDecoder('latin1').decode(data)));
		} else if (NATIVE.test(path)) result.unusable.push(path);
		else {
			const text = readText(path, data, result.language === 'python');
			if (text === null) result.binaries.set(path, data);
			else result.texts.set(path, text);
		}
	}
	for (const [directory, properties] of result.packages) {
		for (const { name, x, y } of targets(properties)) {
			const path = `${directory}${name}.java`.normalize('NFC');
			if (result.texts.has(path)) result.positions.set(path, { x, y });
		}
	}
	return result;
}

/** The directory of the project in the ZIP, with a slash at the end, or "". */
function findRoot(paths: string[]): string {
	const directory = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
	const shallowest = (some: string[]) =>
		some.map(directory).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
	const project = shallowest(paths.filter((path) => PACKAGE_FILE.test(path)));
	if (project !== undefined) return project;
	// Not from BlueJ: what all files have in common, but not the packages.
	const extension = EXTENSIONS[languageOf(paths)];
	let root = shallowest(paths.filter((path) => path.endsWith(extension))) ?? '';
	while (root && !paths.every((path) => path.startsWith(root))) root = directory(root.slice(0, -1));
	return root;
}

interface Target {
	key: string;
	name: string;
	x: number;
	y: number;
}

function targets(properties: Properties): Target[] {
	return Object.keys(properties)
		.map((key) => /^(target\d+)\.name$/.exec(key)?.[1])
		.filter((key) => key !== undefined)
		.map((key) => ({
			key,
			name: properties[`${key}.name`].normalize('NFC'),
			x: Number(properties[`${key}.x`]) || 0,
			y: Number(properties[`${key}.y`]) || 0
		}));
}

const TYPES: Record<SourceInfo['kind'], string> = {
	class: 'ClassTarget',
	abstract: 'AbstractTarget',
	interface: 'InterfaceTarget',
	enum: 'EnumTarget',
	record: 'RecordTarget',
	annotation: 'AnnotationTarget'
};

/** The files of a BlueJ project, with a new package.bluej in each directory. */
export function exportFiles(project: {
	language?: Language;
	texts: Map<string, string>;
	binaries: Map<string, Uint8Array>;
	positions: Map<string, Position>;
	packages: Map<string, Properties>;
}): Files {
	const encoder = new TextEncoder();
	const files: Files = new Map(project.binaries);
	const sources = new Map<string, SourceInfo>();
	for (const [path, text] of project.texts) {
		files.set(path, encoder.encode(text));
		if (path.endsWith('.java')) sources.set(path, analyse(text));
	}
	if (project.language === 'python') return files;
	const uses = arrows(sources).filter((arrow) => arrow.type === 'uses');
	const directoryOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
	const directories = new Set(['', ...project.packages.keys(), ...[...sources.keys()].map(directoryOf)]);
	for (const directory of directories) {
		const old = project.packages.get(directory) ?? {};
		const inside = [...sources].filter(([path]) => directoryOf(path) === directory);
		const properties: Properties = {};
		for (const [key, value] of Object.entries(old)) {
			if (!/^(target|dependency)\d+\./.test(key)) properties[key] = value;
		}
		const oldTargets = targets(old);
		const placeOf = (path: string) => project.positions.get(path) ?? { x: 20, y: 20 };
		// BlueJ knows no places left of or above 0, so everything moves along.
		const shift = {
			x: Math.max(0, ...inside.map(([path]) => -Math.round(placeOf(path).x))),
			y: Math.max(0, ...inside.map(([path]) => -Math.round(placeOf(path).y)))
		};
		let count = 0;
		// What is not a class, such as a package or a CSS file, stays.
		for (const target of oldTargets) {
			const isClass = /Target$/.test(old[`${target.key}.type`] ?? '') && !/^(Package|Parent|Css|Readme)Target$/.test(old[`${target.key}.type`]);
			if (isClass) continue;
			const key = `target${++count}`;
			copyTarget(old, target.key, properties, key);
			for (const axis of ['x', 'y'] as const) {
				const place = Number(properties[`${key}.${axis}`]);
				if (shift[axis] && Number.isFinite(place)) properties[`${key}.${axis}`] = String(place + shift[axis]);
			}
		}
		for (const [path, info] of inside) {
			const name = className(path);
			const key = `target${++count}`;
			const before = oldTargets.find((target) => target.name === name);
			if (before) copyTarget(old, before.key, properties, key);
			else Object.assign(properties, { [`${key}.height`]: '50', [`${key}.width`]: String(Math.max(80, 20 + name.length * 8)), [`${key}.showInterface`]: 'false' });
			const position = placeOf(path);
			properties[`${key}.name`] = name;
			properties[`${key}.x`] = String(Math.round(position.x) + shift.x);
			properties[`${key}.y`] = String(Math.round(position.y) + shift.y);
			properties[`${key}.type`] = info.isTest ? (before && old[`${before.key}.type`]?.startsWith('UnitTest') ? old[`${before.key}.type`] : 'UnitTestTargetJunit5') : TYPES[info.kind];
		}
		const dependencies = uses.filter((arrow) => directoryOf(arrow.from) === directory && directoryOf(arrow.to) === directory);
		dependencies.forEach((arrow, i) => {
			properties[`dependency${i + 1}.from`] = className(arrow.from);
			properties[`dependency${i + 1}.to`] = className(arrow.to);
			properties[`dependency${i + 1}.type`] = 'UsesDependency';
		});
		properties['package.numTargets'] = String(count);
		properties['package.numDependencies'] = String(dependencies.length);
		properties['project.charset'] = 'UTF-8';
		properties['package.showExtends'] ??= 'true';
		properties['package.showUses'] ??= 'true';
		files.set(`${directory}package.bluej`, encoder.encode(formatProperties(properties, 'BlueJ package file')));
	}
	return files;
}

function copyTarget(from: Properties, oldKey: string, to: Properties, newKey: string): void {
	for (const [key, value] of Object.entries(from)) {
		if (key.startsWith(oldKey + '.')) to[newKey + key.slice(oldKey.length)] = value;
	}
}
