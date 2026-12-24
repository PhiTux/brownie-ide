import { expect, it } from 'vitest';
import { code, link, prefix, toHtml, wrap, type Change } from '../src/lib/ui/markdown';

/** The selection is between [ and ], before and after. */
function after(marked: string, change: (text: string, from: number, to: number) => Change): string {
	const from = marked.indexOf('[');
	const to = marked.indexOf(']') - 1;
	const text = marked.replace('[', '').replace(']', '');
	const { from: start, to: end, insert, select } = change(text, from, to);
	const result = text.slice(0, start) + insert + text.slice(end);
	return `${result.slice(0, select[0])}[${result.slice(...select)}]${result.slice(select[1])}`;
}
const bold = (text: string, from: number, to: number) => wrap(text, from, to, '**');
const italic = (text: string, from: number, to: number) => wrap(text, from, to, '*');

it('shows Markdown, but no HTML, pictures or strange links', () => {
	expect(toHtml('**a** und *b*\nc')).toBe('<p><strong>a</strong> und <em>b</em><br>\nc</p>\n');
	expect(toHtml('<img src=x onerror=alert(1)> <b>a</b>')).not.toMatch(/<(img|b)\b/);
	expect(toHtml('![x](https://example.org/x.png)')).not.toContain('<img');
	expect(toHtml('[a](https://example.org)')).toContain('<a href="https://example.org" target="_blank" rel="noopener noreferrer">');
	for (const address of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '&#106;avascript:alert(1)', 'data:image/png;base64,AA', '//example.org', '#/users']) expect(toHtml(`[a](${address})`)).not.toContain('<a');
});

it('lets nothing through that could run, whatever is put together', () => {
	const pieces = ['<', '>', '"', "'", '`', '```', '[', ']', '(', ')', '!', '\\', '\n', '\n\n', ' ', '|', '-|-', ':', '&lt;', '&#x3c;', '&quot;', '&#106;', '&Tab;', '\t', '\0', '%22', '//', '#', '- ', '> ', '*', '~~', 'a', 'http://', 'https://x.de/', 'www.x.de', 'mailto:', 'javascript:', 'JAVA\nSCRIPT:', 'data:text/html,', 'vbscript:', '<script>', '</script>', '<img src=x onerror=alert(1)>', '<svg/onload=alert(1)>', ' onclick=alert(1) ', '" onmouseover="alert(1)', '[x]: ', '[x]', '```"><b>', '<https://x.de/">', '<!--', '-->', '<![CDATA['];
	const tag = /<\/?(?:p|br|em|strong|s|code|pre|blockquote|ul|ol|li|h[1-6]|hr|table|thead|tbody|tr|th|td|a)(?: (?:start="\d+"|style="text-align:(?:left|right|center)"|class="language-[^"<>]*"|title="[^"<>]*"|target="_blank"|rel="noopener noreferrer"|href="(?:(?:https?:|mailto:)[^"<>]*)?"))*>/gi;
	let seed = 1;
	const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
	for (let i = 0; i < 40_000; i++) {
		const text = Array.from({ length: 1 + random(12) }, () => pieces[random(pieces.length)]).join('');
		expect(toHtml(text).replace(tag, ''), JSON.stringify(text)).not.toMatch(/[<>]/);
	}
});

it('puts marks around the selection, or takes them away', () => {
	expect(after('ein [Wort] hier', bold)).toBe('ein **[Wort]** hier');
	expect(after('ein **[Wort]** hier', bold)).toBe('ein [Wort] hier');
	expect(after('ein [**Wort**] hier', bold)).toBe('ein [Wort] hier');
	expect(after('ein[ Wort ]hier', bold)).toBe('ein **[Wort]** hier');
	expect(after('ein []', bold)).toBe('ein **[]**');
	expect(after('ein **Wort[]**', bold)).toBe('ein **Wort**[]');
	expect(after('ein []**Wort**', bold)).toBe('ein **[]****Wort**');
	expect(after('ein **[Wort]**', italic)).toBe('ein ***[Wort]***');
	expect(after('ein ***[Wort]***', italic)).toBe('ein **[Wort]**');
	expect(after('ein *[Wort]*', italic)).toBe('ein [Wort]');
	expect(after('[**Wort**]', italic)).toBe('*[**Wort**]*');
});

it('makes lines headings and lists', () => {
	expect(after('a\nb[]c\nd', (...at) => prefix(...at, 'heading'))).toBe('a\n## bc[]\nd');
	expect(after('## a[]', (...at) => prefix(...at, 'heading'))).toBe('a[]');
	expect(after('[a\n\nb\n]c', (...at) => prefix(...at, 'numbers'))).toBe('[1. a\n\n2. b]\nc');
	expect(after('[1. a\n2. b]', (...at) => prefix(...at, 'list'))).toBe('[- a\n- b]');
	expect(after('[- a\n- b]', (...at) => prefix(...at, 'list'))).toBe('[a\nb]');
	expect(after('[]', (...at) => prefix(...at, 'list'))).toBe('- []');
});

it('makes code and links', () => {
	expect(after('die Klasse [Konto]', code)).toBe('die Klasse `[Konto]`');
	expect(after('so: [int a;\nint b;] fertig', code)).toBe('so: \n```java\n[int a;\nint b;]\n```\n fertig');
	expect(link('siehe hier', 6, 10, 'Text')).toEqual({ from: 6, to: 10, insert: '[hier](https://)', select: [13, 21] });
	expect(link('', 0, 0, 'Text')).toEqual({ from: 0, to: 0, insert: '[Text](https://)', select: [7, 15] });
	expect(link('https://example.org', 0, 19, 'Text')).toEqual({ from: 0, to: 19, insert: '[Text](https://example.org)', select: [1, 5] });
});
