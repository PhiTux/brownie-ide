import { beforeAll, describe, expect, it } from 'vitest';
import { setLocale } from '../src/lib/paraglide/runtime';
import { explainMistake } from '../src/lib/python/mistakes';

beforeAll(() => void setLocale('de', { reload: false }));
/** The place is that of the part in the line. */
const explain = (message: string, text = '', part = text) => explainMistake(message, { text, column: text.indexOf(part) + 1, end: text.indexOf(part) + part.length + 1 });

describe('mistakes of Python', () => {
	it.each([
		["NameError: name 'flaech' is not defined. Did you mean: 'flaeche'?", '„flaech“ gibt es hier nicht. Meintest du „flaeche“? (NameError)'],
		["NameError: name 'random' is not defined. Did you forget to import 'random'?", '„random“ gibt es hier nicht. Fehlt oben „import random“? (NameError)'],
		["AttributeError: 'str' object has no attribute 'uper'. Did you mean: 'upper'?", 'str (Text) hat kein „uper“. Meintest du „upper“? (AttributeError)'],
		["AttributeError: module 'random' has no attribute 'randint' (consider renaming '/project/random.py' since it has the same name as the standard library module named 'random' and prevents importing that standard library module)", 'Deine Datei „random.py“ heißt wie das Modul „random“ und wird stattdessen geladen. Benenne sie um. (AttributeError)'],
		["ModuleNotFoundError: No module named 'maht'. Did you mean: 'math'?", 'Das Modul „maht“ gibt es nicht. Meintest du „math“? (ModuleNotFoundError)'],
		['TypeError: can only concatenate str (not "int") to str', '„+“ kann Text nicht mit int (ganze Zahl) verbinden. Wandle den Wert vorher mit str(…) um. (TypeError)'],
		["TypeError: A.__init__() missing 2 required positional arguments: 'a' and 'b'", 'Beim Aufruf von A() fehlen 2 Werte: a, b. (TypeError)'],
		['TypeError: Konto.zeige() takes 0 positional arguments but 1 was given', 'Der Methode Konto.zeige() fehlt „self“ als erster Parameter. (TypeError)'],
		['TypeError: len() takes exactly one argument (2 given)', 'len() bekommt nicht so viele Werte, wie es braucht: 2 statt 1. (TypeError)'],
		['IndexError: pop index out of range', 'Diese Stelle gibt es nicht: die Liste ist kürzer. Gezählt wird ab 0. (IndexError)'],
		["ValueError: could not convert string to float: '3,5'", "'3,5' hat ein Komma. Kommazahlen schreibt man in Python mit einem Punkt. (ValueError)"],
		["SyntaxError: '(' was never closed", 'Die Klammer „(“ wird nicht geschlossen. (SyntaxError)'],
		["IndentationError: expected an indented block after function definition on line 3", 'Nach „def“ in Zeile 3 muss eine eingerückte Zeile folgen. (IndentationError)'],
		["SyntaxError: invalid syntax. Did you mean 'while'?", 'Hier ist wohl ein Wort falsch geschrieben. Meintest du „while“? (SyntaxError)'],
		['turtle.TurtleGraphicsError: bad color string: rott', 'Die Farbe „rott“ gibt es nicht. (TurtleGraphicsError)']
	])('%s', (message, explained) => expect(explain(message)).toBe(explained));

	it.each([
		['if x === 3:', '=', 'schreibe „==“'],
		['x && y', '&', 'schreibe „and“'],
		['class = 3', '=', '„class“ ist ein Wort der Sprache'],
		['int x = 5', 'x', 'Lass „int“ weg'],
		['x = a b', 'b', 'Python versteht „b“'],
		['for i range(3):', 'range', 'fehlt „in“']
	])('unclear: %s', (text, part, explained) => expect(explain('SyntaxError: invalid syntax', text, part)).toContain(explained));

	it('knows that a condition compares', () => {
		const message = "SyntaxError: cannot assign to literal here. Maybe you meant '==' instead of '='?";
		expect(explain(message, 'if 3 = x:', '3')).toContain('Zum Vergleichen');
		expect(explain(message, '3 = x', '3')).toContain('Hier muss eine Variable stehen');
	});

	it('keeps what it does not know', () => {
		for (const message of ['KontoError: Zu wenig Geld', 'ValueError', 'StopIteration', "ValueError: time data 'a' does not match format '%d'"]) expect(explain(message)).toBe(message);
	});
});
