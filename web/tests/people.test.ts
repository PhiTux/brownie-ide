import { expect, test } from 'vitest';
import { parsePeople } from '../src/lib/ui/people';

test('names as people write them', () => {
	expect(parsePeople('Mira Beispiel\n\n  Beispiel,  Ben \r\nAnna-Lena von der Heide\n')).toEqual([
		{ name: 'Mira Beispiel', login: '' },
		{ name: 'Ben Beispiel', login: '' },
		{ name: 'Anna-Lena von der Heide', login: '' }
	]);
});

test('columns from a spreadsheet', () => {
	// The name is one cell, also a name of one word.
	expect(parsePeople('\ufeffCem Beispiel;cem.b\nDana Beispiel\nElif;elif.b\n;;\n')).toEqual([
		{ name: 'Cem Beispiel', login: 'cem.b' },
		{ name: 'Dana Beispiel', login: '' },
		{ name: 'Elif', login: 'elif.b' }
	]);
	expect(parsePeople('Elif Beispiel\telif')).toEqual([{ name: 'Elif Beispiel', login: 'elif' }]);
	expect(parsePeople('Nachname;Vorname;Klasse;Benutzername\n"Beispiel";Finn;10b;finn.b')).toEqual([{ name: 'Finn Beispiel', login: 'finn.b' }]);
	expect(parsePeople('Vorname,Nachname\nFinn,Beispiel')).toEqual([{ name: 'Finn Beispiel', login: '' }]);
	expect(parsePeople('Name;Klasse\nBeispiel, Finn;10b')).toEqual([{ name: 'Finn Beispiel', login: '' }]);
});
