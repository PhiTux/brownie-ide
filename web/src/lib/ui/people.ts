// Lists of people, typed in or from a spreadsheet.

export interface Person {
	name: string;
	/** Empty: the server makes one of the name. */
	login: string;
}

/** What the first line of a spreadsheet may be. */
const HEADER = /^(vollständiger |ganzer |full )?name$/i;

/**
 * One person per line. The first field is always the whole name as it is
 * written, the second one, after a comma, semicolon or tab, the login:
 * "Mira Beispiel, mira.b".
 */
export function parsePeople(text: string): Person[] {
	const people = text
		.replace(/^\ufeff/, '')
		.split(/\r\n|\r|\n/)
		.map((line): Person => {
			const separator = [';', '\t'].find((separator) => line.includes(separator)) ?? ',';
			const [name, login = ''] = split(line, separator);
			return { name: name.replace(/\s+/g, ' ').trim(), login };
		})
		.filter((person) => person.name);
	return HEADER.test(people[0]?.name ?? '') ? people.slice(1) : people;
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
