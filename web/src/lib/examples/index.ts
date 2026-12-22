import { m } from '../paraglide/messages';

const files = import.meta.glob<string>('./*/*.java', { query: '?raw', import: 'default', eager: true });

function load(directory: string, places: Record<string, [number, number]>) {
	const texts = new Map<string, string>();
	for (const [path, text] of Object.entries(files)) {
		const [, folder, name] = path.split('/');
		if (folder === directory) texts.set(name, text);
	}
	return { texts, positions: new Map(Object.entries(places).map(([name, [x, y]]) => [`${name}.java`, { x, y }])), binaries: new Map(), packages: new Map() };
}

export const examples = [
	{ name: m.example_ampel_name, text: m.example_ampel_text, content: load('ampel', { AmpelFenster: [30, 30], Ampel: [200, 130], Lampe: [110, 240] }) },
	{ name: m.example_formen_name, text: m.example_formen_text, content: load('formen', { Zeichnung: [30, 30], Form: [210, 100], Kreis: [100, 220], Rechteck: [280, 220] }) }
];
