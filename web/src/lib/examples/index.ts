import { m } from '../paraglide/messages';
import type { Language } from '../project/language';

const files = import.meta.glob<string>(['./*/*.java', './*/*.py'], { query: '?raw', import: 'default', eager: true });

function load(directory: string, places: Record<string, [number, number]> | null) {
	const texts = new Map<string, string>();
	for (const [path, text] of Object.entries(files)) {
		const [, folder, name] = path.split('/');
		if (folder === directory) texts.set(name, text);
	}
	const language: Language = places ? 'java' : 'python';
	return { language, texts, positions: new Map(Object.entries(places ?? {}).map(([name, [x, y]]) => [`${name}.java`, { x, y }])), binaries: new Map(), packages: new Map() };
}

export const examples = [
	{ name: m.example_ampel_name, text: m.example_ampel_text, content: load('ampel', { AmpelFenster: [30, 30], Ampel: [200, 130], Lampe: [110, 240] }) },
	{ name: m.example_formen_name, text: m.example_formen_text, content: load('formen', { Zeichnung: [30, 30], Form: [210, 100], Kreis: [100, 220], Rechteck: [280, 220] }) },
	{ name: m.example_raetsel_name, text: m.example_raetsel_text, content: load('raetsel', null) },
	{ name: m.example_blume_name, text: m.example_blume_text, content: load('blume', null) },
	{ name: m.example_fangspiel_name, text: m.example_fangspiel_text, content: load('fangspiel', null) }
];
