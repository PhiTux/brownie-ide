import { expect, test } from 'vitest';
import { parsePeople } from '../src/lib/ui/people';

test('the first field is the name, the second one the login', () => {
	expect(parsePeople('Mira  Beispiel\n\nBen Beispiel, ben.b\r\nCem Beispiel;cem.b;10b\nFinn Beispiel\tfinn\nElif\n;;\nAnna-Lena von der Heide,\n')).toEqual([
		{ name: 'Mira Beispiel', login: '' },
		{ name: 'Ben Beispiel', login: 'ben.b' },
		{ name: 'Cem Beispiel', login: 'cem.b' },
		{ name: 'Finn Beispiel', login: 'finn' },
		{ name: 'Elif', login: '' },
		{ name: 'Anna-Lena von der Heide', login: '' }
	]);
});

test('nothing is turned around', () => {
	expect(parsePeople('Beispiel, Mira\n"Beispiel, Gina",gina')).toEqual([
		{ name: 'Beispiel', login: 'Mira' },
		{ name: 'Beispiel, Gina', login: 'gina' }
	]);
});

test('a spreadsheet, also with a first line that names the columns', () => {
	expect(parsePeople('\ufeffName;Benutzername\nCem Beispiel;cem.b\nDana Beispiel;')).toEqual([
		{ name: 'Cem Beispiel', login: 'cem.b' },
		{ name: 'Dana Beispiel', login: '' }
	]);
	expect(parsePeople('')).toEqual([]);
});
