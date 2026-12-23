// How large the code is shown. This browser remembers it: it depends on the screen.

const STEPS = [50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

function stored(): number {
	try {
		const percent = Number(localStorage.getItem('zoom'));
		return STEPS.includes(percent) ? percent : 100;
	} catch {
		return 100;
	}
}
let percent = $state(stored());

function set(value: number) {
	percent = value;
	try {
		if (value === 100) localStorage.removeItem('zoom');
		else localStorage.setItem('zoom', String(value));
	} catch {
		// Then it holds until the page is left.
	}
}

export const zoom = {
	get percent() {
		return percent;
	},
	get smaller() {
		return percent > STEPS[0];
	},
	get larger() {
		return percent < STEPS.at(-1)!;
	},
	step(direction: 1 | -1) {
		set(STEPS[STEPS.indexOf(percent) + direction] ?? percent);
	},
	reset: () => set(100)
};

/** An attachment: Ctrl with the wheel or with + - 0 changes the size of the code, not of the page. */
export function zoomable(area: HTMLElement) {
	let turned = 0;
	const over = new AbortController();
	area.addEventListener(
		'wheel',
		(e) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			// A wheel turns by about 100 at once, two fingers on a touchpad by a few.
			const by = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 40;
			if (by * turned < 0) turned = 0;
			turned += by;
			if (Math.abs(turned) < 40) return;
			zoom.step(turned < 0 ? 1 : -1);
			turned = 0;
		},
		{ passive: false, signal: over.signal }
	);
	area.addEventListener(
		'keydown',
		(e) => {
			if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
			// On some keyboards, + is at = with the shift key.
			if (e.key === '+' || e.key === '=') zoom.step(1);
			else if (e.key === '-' || e.key === '_') zoom.step(-1);
			else if (e.key === '0') zoom.reset();
			else return;
			e.preventDefault();
		},
		{ signal: over.signal }
	);
	return () => over.abort();
}
