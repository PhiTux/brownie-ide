// Lists of people, typed in or from a spreadsheet.

export interface Person {
	name: string;
	/** Empty: the server makes one of the name. */
	login: string;
}

const HEADERS: Record<string, 'first' | 'last' | 'name' | 'login'> = {
	vorname: 'first',
	'first name': 'first',
	firstname: 'first',
	nachname: 'last',
	familienname: 'last',
	'last name': 'last',
	lastname: 'last',
	surname: 'last',
	name: 'name',
	benutzername: 'login',
	benutzer: 'login',
	account: 'login',
	login: 'login',
	username: 'login'
};

/**
 * One person per line, the whole name in one cell: "Mira Beispiel" or
 * "Beispiel, Mira". A second cell, after a semicolon or tab, is the login:
 * "Mira Beispiel;mira.b". A file may instead name its columns in the first
 * line; only then first and last names in two columns are joined.
 */
export function parsePeople(text: string): Person[] {
	const lines = text
		.replace(/^\ufeff/, '')
		.split(/\r\n|\r|\n/)
		.filter((line) => line.trim() && !/^[\s;,\t"]*$/.test(line));
	if (!lines.length) return [];
	const separator = lines[0].includes(';') ? ';' : lines[0].includes('\t') ? '\t' : null;
	const cells = (line: string) => (separator ? split(line, separator) : [line]);
	const head = (separator ? cells(lines[0]) : split(lines[0], ',')).map((cell) => HEADERS[cell.toLowerCase()]);
	const hasHead = head.every((kind, i) => kind || i > 0) && head.some((kind) => kind === 'last' || kind === 'name') && !!head[0];
	const people = (hasHead ? lines.slice(1) : lines).map((line): Person => {
		if (hasHead) {
			const row = separator ? cells(line) : split(line, ',');
			const get = (kind: string) => row[head.indexOf(kind as 'name')] ?? '';
			return { name: turn(get('name')) || `${get('first')} ${get('last')}`, login: get('login') };
		}
		const row = cells(line);
		return { name: turn(row[0]), login: row[1] ?? '' };
	});
	return people.map(({ name, login }) => ({ name: name.replace(/\s+/g, ' ').trim(), login: login.trim() })).filter((person) => person.name);
}

/** "Beispiel, Mira" → "Mira Beispiel" */
function turn(name: string): string {
	const [last, first] = name.split(',');
	return first?.trim() ? `${first.trim()} ${last.trim()}` : name.replace(/,/g, '').trim();
}

function split(line: string, separator: string): string[] {
	const result: string[] = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const char = line[i];
		if (char === '"') {
			if (quoted && line[i + 1] === '"') cell += line[++i];
			else quoted = !quoted;
		} else if (char === separator && !quoted) {
			result.push(cell.trim());
			cell = '';
		} else cell += char;
	}
	return [...result, cell.trim()];
}
