// Finding and replacing in the code (Ctrl+F), in one row above it if there is room.

import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, runScopeHandlers, type Panel, type ViewUpdate } from '@codemirror/view';
import { m } from '../paraglide/messages';

/** More are not counted. */
const MANY = 999;

const ICONS = { previous: 'M4 10.500 9 5.500 14 10.500', next: 'M4 7.500 9 12.500 14 7.500', close: 'M4.500 4.500 13.500 13.500M13.500 4.500 4.500 13.500' };

function button(label: string, content: { text: string } | { icon: keyof typeof ICONS }, onclick: () => void): HTMLButtonElement {
	const element = document.createElement('button');
	element.type = 'button';
	element.className = 'button plain small';
	if ('text' in content) element.textContent = content.text;
	else element.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[content.icon]}"/></svg>`;
	if (element.textContent !== label) element.setAttribute('aria-label', (element.title = label));
	element.onclick = onclick;
	return element;
}

function field(label: string, value: string): HTMLInputElement {
	const element = document.createElement('input');
	// So that password managers leave it alone.
	element.type = 'search';
	element.autocomplete = 'off';
	element.spellcheck = false;
	element.placeholder = label;
	element.setAttribute('aria-label', label);
	element.value = value;
	return element;
}

function group(name: string, ...children: HTMLElement[]): HTMLDivElement {
	const element = document.createElement('div');
	element.className = name;
	element.append(...children);
	return element;
}

function panel(view: EditorView): Panel {
	let query = getSearchQuery(view.state);
	const find = field(m.search_find(), query.search);
	find.setAttribute('main-field', 'true');
	const replace = field(m.search_replace_with(), query.replace);
	const count = document.createElement('span');
	count.setAttribute('role', 'status');
	const toggle = (label: string, text: string, on: boolean) => {
		const element = button(label, { text }, () => {
			element.ariaPressed = String(element.ariaPressed !== 'true');
			commit();
			find.focus();
		});
		element.ariaPressed = String(on);
		return element;
	};
	const exact = toggle(m.search_case(), 'Aa', query.caseSensitive);
	const whole = toggle(m.search_word(), '[ab]', query.wholeWord);
	const pattern = toggle(m.search_regex(), '.*', query.regexp);
	const steps = [button(m.search_previous(), { icon: 'previous' }, () => findPrevious(view)), button(m.search_next(), { icon: 'next' }, () => findNext(view))];
	const replacing = [button(m.search_replace(), { text: m.search_replace() }, () => replaceNext(view)), button(m.search_replace_all_title(), { text: m.search_replace_all() }, () => replaceAll(view))];

	function commit() {
		const regexp = pattern.ariaPressed === 'true';
		// Only there, \n is a new line.
		const next = new SearchQuery({ search: find.value, replace: replace.value, caseSensitive: exact.ariaPressed === 'true', wholeWord: whole.ariaPressed === 'true', regexp, literal: !regexp });
		if (next.eq(query)) return;
		view.dispatch({ effects: setSearchQuery.of(next) });
	}

	/** While one types, the first place from the cursor on is shown. */
	function show() {
		commit();
		if (!query.valid) return;
		const { from } = view.state.selection.main;
		const later = query.getCursor(view.state, from).next();
		const { done, value } = later.done ? query.getCursor(view.state).next() : later;
		if (!done) view.dispatch({ selection: { anchor: value.from, head: value.to }, effects: EditorView.scrollIntoView(value.from, { y: 'nearest', yMargin: 60 }), userEvent: 'select.search' });
	}

	function look() {
		const { main } = view.state.selection;
		let all = 0;
		let current = 0;
		if (query.valid) {
			const places = query.getCursor(view.state);
			for (let place = places.next(); !place.done && all <= MANY; place = places.next()) {
				all++;
				if (place.value.from === main.from && place.value.to === main.to) current = all;
			}
		}
		const number = all > MANY ? `${MANY}+` : String(all);
		count.textContent = !query.search ? '' : !query.valid ? m.search_invalid() : !all ? m.search_none() : current ? m.search_count({ current, all: number }) : number;
		dom.classList.toggle('none', !!query.search && !all);
		for (const element of [...steps, ...replacing]) element.disabled = !all;
	}

	find.oninput = show;
	replace.oninput = commit;
	const dom = group(
		'cm-find',
		group('cm-find-row', group('cm-find-field', find, count), group('cm-find-buttons', ...steps, exact, whole, pattern)),
		...(view.state.readOnly ? [] : [group('cm-find-row', group('cm-find-field', replace), group('cm-find-buttons', ...replacing))])
	);
	const close = button(m.search_close(), { icon: 'close' }, () => closeSearchPanel(view));
	close.classList.add('cm-find-close');
	dom.append(close);
	dom.setAttribute('role', 'search');
	dom.onkeydown = (e) => {
		if (runScopeHandlers(view, e, 'search-panel')) return e.preventDefault();
		if (e.key !== 'Enter' || e.isComposing) return;
		if (e.target === find) (e.shiftKey ? findPrevious : findNext)(view);
		else if (e.target === replace) replaceNext(view);
		else return;
		e.preventDefault();
	};
	look();

	return {
		dom,
		top: true,
		mount: () => find.select(),
		update(update: ViewUpdate) {
			const next = getSearchQuery(update.state);
			const changed = !next.eq(query);
			if (changed) {
				query = next;
				if (find.value !== query.search) find.value = query.search;
				if (replace.value !== query.replace) replace.value = query.replace;
				exact.ariaPressed = String(query.caseSensitive);
				whole.ariaPressed = String(query.wholeWord);
				pattern.ariaPressed = String(query.regexp);
			}
			if (changed || update.docChanged || update.selectionSet) look();
		}
	};
}

const look = EditorView.theme({
	'.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--sans)', fontSize: '15px' },
	'.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
	'.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
	'.cm-find': { position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '6px 14px', padding: '6px 48px 6px 8px' },
	'.cm-find-row': { display: 'flex', flex: '1 1 300px', gap: '6px', minWidth: '0' },
	'.cm-find-field': { position: 'relative', display: 'flex', flex: '1 1 0', minWidth: '90px', alignItems: 'center' },
	'.cm-find-field input, .cm-dialog .cm-textfield': {
		width: '100%',
		minWidth: '0',
		height: 'var(--small)',
		padding: '0 10px',
		border: '1px solid var(--strong)',
		borderRadius: '8px',
		backgroundColor: 'var(--surface)',
		color: 'var(--ink)',
		font: 'inherit',
		appearance: 'none'
	},
	'.cm-find-field input::placeholder': { color: 'var(--muted)', opacity: '1' },
	'.cm-find-field input::-webkit-search-cancel-button': { display: 'none' },
	'.cm-find-field:has(span) input': { paddingRight: '92px' },
	'.cm-find-field span': { position: 'absolute', right: '10px', color: 'var(--muted)', fontSize: '13px', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' },
	'.cm-find.none .cm-find-field span': { color: 'var(--error)' },
	'.cm-find-buttons': { display: 'flex', flex: 'none', gap: '4px' },
	'.cm-find .button[aria-pressed=true]': { borderColor: 'var(--accent)', backgroundColor: 'var(--selection)' },
	'.cm-find .button:has(svg)': { width: 'var(--small)' },
	'.cm-find .button svg': { flex: 'none' },
	'.cm-find-field input:focus-visible, .cm-dialog .cm-textfield:focus-visible': { borderColor: 'var(--accent)', outline: '2px solid var(--accent)', outlineOffset: '-2px' },
	'.cm-find .cm-find-close': { position: 'absolute', top: '6px', right: '8px' },
	'.cm-searchMatch': { borderRadius: '3px', backgroundColor: 'light-dark(#ffe58a, #6a5a1c)' },
	'.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'light-dark(#ffb54d, #a86a00)', outline: '1px solid light-dark(#a86a00, #ffc861)' },
	// Going to a line (Ctrl+Alt+G).
	'.cm-dialog': { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 48px 6px 8px' },
	'.cm-dialog form': { display: 'flex', alignItems: 'center', gap: '8px' },
	'.cm-dialog label': { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', whiteSpace: 'nowrap' },
	'.cm-dialog .cm-textfield': { width: '90px' },
	'.cm-dialog .cm-button': { height: 'var(--small)', padding: '0 12px', border: '1px solid var(--button-line)', borderRadius: '8px', background: 'var(--button)', color: 'var(--ink)', font: 'inherit', cursor: 'pointer' },
	'.cm-dialog .cm-dialog-close': { top: '6px', right: '14px', color: 'var(--ink)', fontSize: '22px', cursor: 'pointer' }
});

export const searching = (): Extension => [
	search({ top: true, literal: true, createPanel: panel }),
	EditorState.phrases.of({ 'Go to line': m.search_line(), go: m.search_go(), close: m.search_close(), 'current match': m.search_current(), 'on line': m.search_on_line(), 'replaced match on line $': m.search_replaced_one(), 'replaced $ matches': m.search_replaced_all() }),
	look
];
