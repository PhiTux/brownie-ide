/** Opens the menu once the button is up again, as that would close it. */
export function onContextMenu(e: MouseEvent, open: (anchor: HTMLElement) => void) {
	e.preventDefault();
	const anchor = e.currentTarget as HTMLElement;
	if (e.buttons === 0) open(anchor);
	else addEventListener('pointerup', () => setTimeout(() => open(anchor)), { once: true });
}

/** An attachment: a menu by right click, by keyboard, or by touching for a while. */
export const contextMenu = (open: (anchor: HTMLElement) => void) => (anchor: HTMLElement) => {
	let held: ReturnType<typeof setTimeout> | undefined;
	const over = new AbortController();
	const { signal } = over;

	anchor.addEventListener(
		'contextmenu',
		(e) => {
			clearTimeout(held);
			onContextMenu(e, open);
		},
		{ signal }
	);

	// Not every browser sends a context menu event for these keys.
	anchor.addEventListener(
		'keydown',
		(e) => {
			if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
			e.preventDefault();
			open(anchor);
		},
		{ signal }
	);

	// Safari on an iPad has no context menu event for a long press.
	anchor.addEventListener(
		'pointerdown',
		({ pointerType, clientX, clientY }) => {
			if (pointerType === 'mouse') return;
			const end = () => {
				clearTimeout(held);
				removeEventListener('pointermove', move);
				removeEventListener('pointerup', end);
				removeEventListener('pointercancel', end);
			};
			const move = (e: PointerEvent) => Math.hypot(e.clientX - clientX, e.clientY - clientY) > 8 && end();
			held = setTimeout(() => {
				end();
				addEventListener('pointerup', () => setTimeout(() => open(anchor)), { once: true });
			}, 500);
			addEventListener('pointermove', move);
			addEventListener('pointerup', end);
			addEventListener('pointercancel', end);
		},
		{ signal }
	);

	return () => {
		clearTimeout(held);
		over.abort();
	};
};
