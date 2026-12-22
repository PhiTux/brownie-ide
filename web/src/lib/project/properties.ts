// Java's .properties format, which package.bluej uses.

export type Properties = Record<string, string>;

export function parseProperties(text: string): Properties {
	const result: Properties = {};
	const lines = text.split(/\r\n|\r|\n/);
	for (let i = 0; i < lines.length; i++) {
		let line = lines[i].replace(/^[ \t\f]+/, '');
		if (!line || line[0] === '#' || line[0] === '!') continue;
		// An odd number of backslashes at the end continues the line.
		while (/(?:^|[^\\])(?:\\\\)*\\$/.test(line) && i + 1 < lines.length) {
			line = line.slice(0, -1) + lines[++i].replace(/^[ \t\f]+/, '');
		}
		const [, key, value] = /^((?:\\.|[^\\=: \t\f])*)[ \t\f]*[=:]?[ \t\f]*(.*)$/.exec(line)!;
		result[unescape(key)] = unescape(value);
	}
	return result;
}

function unescape(text: string): string {
	return text.replace(/\\(?:u([0-9a-fA-F]{4})|(.?))/g, (_, code, char) => {
		if (code) return String.fromCharCode(parseInt(code, 16));
		return { t: '\t', n: '\n', r: '\r', f: '\f' }[char as string] ?? char;
	});
}

export function formatProperties(properties: Properties, comment: string): string {
	const lines = Object.keys(properties)
		.sort()
		.map((key) => `${escape(key, true)}=${escape(properties[key], false)}`);
	return `#${comment}\n${lines.join('\n')}\n`;
}

function escape(text: string, isKey: boolean): string {
	return text.replace(/[\\\t\n\r\f=:#! ]|[^\x20-\x7e]/g, (char, index) => {
		if (char === ' ') return isKey || index === 0 ? '\\ ' : ' ';
		const letter = { '\t': 't', '\n': 'n', '\r': 'r', '\f': 'f' }[char];
		if (letter) return '\\' + letter;
		if (char > '~' || char < ' ') return '\\u' + char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
		return '\\' + char;
	});
}
