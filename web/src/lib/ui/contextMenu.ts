/** Opens the menu once the button is up again, as that would close it. */
export function onContextMenu(e: MouseEvent & { currentTarget: HTMLElement }, open: (anchor: HTMLElement) => void) {
	e.preventDefault();
	const anchor = e.currentTarget;
	if (e.buttons === 0) open(anchor);
	else addEventListener('pointerup', () => setTimeout(() => open(anchor)), { once: true });
}
