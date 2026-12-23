import MarkdownIt from 'markdown-it';

// The text of a task is Markdown. It is written by somebody else than the one
// who reads it: HTML in it is shown as text, links lead only to websites and
// mail addresses, and pictures, which would tell other servers who reads, are
// left out.

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true }).disable('image');
markdown.validateLink = (url) => /^(https?:|mailto:)/i.test(url.trim());
markdown.renderer.rules.link_open = (tokens, i, options, _, self) => {
	tokens[i].attrSet('target', '_blank');
	tokens[i].attrSet('rel', 'noopener noreferrer');
	return self.renderToken(tokens, i, options);
};

export const toHtml = (text: string) => markdown.render(text);

/** What to write instead of a part of the text, and what is selected then. */
export interface Change {
	from: number;
	to: number;
	insert: string;
	select: [from: number, to: number];
}

/** Puts marks such as ** around a part of the text, or takes them away. */
export function wrap(text: string, from: number, to: number, mark: string): Change {
	const part = text.slice(from, to);
	// Marks next to a space don't count.
	from += part.length - part.trimStart().length;
	to = Math.max(from, to - (part.length - part.trimEnd().length));
	const inside = text.slice(from, to);
	const { length } = mark;
	/** * is also at the edge of **. */
	const single = (edge: string) => mark !== '*' || /^(\*|\*{3})$/.test(edge);
	const before = /\**$/.exec(text.slice(0, from))![0];
	if (text.slice(from - length, from) === mark && text.slice(to, to + length) === mark && single(before)) {
		return { from: from - length, to: to + length, insert: inside, select: [from - length, to - length] };
	}
	// At the end of what is marked: on behind it.
	const line = text.slice(text.lastIndexOf('\n', from - 1) + 1, from);
	if (!inside && text.startsWith(mark, from) && single(/^\**/.exec(text.slice(from))![0]) && line.split(mark).length % 2 === 0) {
		return { from, to, insert: '', select: [from + length, from + length] };
	}
	if (inside.length > 2 * length && inside.startsWith(mark) && inside.endsWith(mark) && single(/^\**/.exec(inside)![0])) {
		return { from, to, insert: inside.slice(length, -length), select: [from, to - 2 * length] };
	}
	return { from, to, insert: mark + inside + mark, select: [from + length, to + length] };
}

const PREFIXES = {
	heading: { has: /^#{1,6} +/, make: () => '## ' },
	list: { has: /^[-*+] +/, make: () => '- ' },
	numbers: { has: /^\d+[.)] +/, make: (i: number) => `${i + 1}. ` }
};
export type Prefix = keyof typeof PREFIXES;

/** Makes the lines headings or a list, or takes that away. */
export function prefix(text: string, from: number, to: number, kind: Prefix): Change {
	const start = text.lastIndexOf('\n', from - 1) + 1;
	// A line whose start alone is selected is not meant.
	const last = to > from && text[to - 1] === '\n' ? to - 1 : to;
	const end = text.indexOf('\n', last) < 0 ? text.length : text.indexOf('\n', last);
	const lines = text.slice(start, end).split('\n');
	const { has, make } = PREFIXES[kind];
	const full = lines.filter((line) => line.trim());
	const remove = full.length > 0 && full.every((line) => has.test(line));
	let count = 0;
	const changed = lines.map((line) => {
		if (!line.trim() && lines.length > 1) return line;
		if (remove) return line.replace(has, '');
		const bare = Object.values(PREFIXES).reduce((rest, other) => rest.replace(other.has, ''), line);
		return make(count++) + bare;
	});
	const insert = changed.join('\n');
	const at = start + insert.length;
	return { from: start, to: end, insert, select: lines.length > 1 ? [start, at] : [at, at] };
}

/** One line becomes code in the text, several become a block. */
export function code(text: string, from: number, to: number): Change {
	const part = text.slice(from, to);
	if (!part.includes('\n')) return wrap(text, from, to, '`');
	const start = from && text[from - 1] !== '\n' ? '\n```java\n' : '```java\n';
	const end = `${part.endsWith('\n') ? '' : '\n'}\`\`\`${to < text.length && text[to] !== '\n' ? '\n' : ''}`;
	return { from, to, insert: start + part + end, select: [from + start.length, from + start.length + part.length] };
}

/** Selected is what is still missing: the address, or the text. */
export function link(text: string, from: number, to: number, name: string): Change {
	const part = text.slice(from, to).trim();
	if (/^https?:\/\/\S+$/.test(part)) return { from, to, insert: `[${name}](${part})`, select: [from + 1, from + 1 + name.length] };
	const shown = part || name;
	const at = from + shown.length + 3;
	return { from, to, insert: `[${shown}](https://)`, select: [at, at + 'https://'.length] };
}
