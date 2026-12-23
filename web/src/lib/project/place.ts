import type { Position } from './bluej';

export interface Box extends Position {
	width: number;
	height: number;
}

/**
 * A place for a box within the view that touches no other: the one nearest to
 * a point, or else the first from the top left. Null if there is none.
 */
export function placeWithin(view: Box, taken: Box[], size: { width: number; height: number }, near?: Position): Position | null {
	const [edge, gap, step] = [16, 14, 12];
	const [right, bottom] = [view.x + view.width - edge - size.width, view.y + view.height - edge - size.height];
	const free = ({ x, y }: Position) =>
		taken.every((t) => x >= t.x + t.width + gap || x + size.width + gap <= t.x || y >= t.y + t.height + gap || y + size.height + gap <= t.y);
	let best: Position | null = null;
	let least = Infinity;
	const consider = (place: Position) => {
		const distance = near ? Math.hypot(place.x - near.x, place.y - near.y) : 0;
		if (distance < least && free(place)) [best, least] = [{ x: Math.round(place.x), y: Math.round(place.y) }, distance];
	};
	if (right < view.x + edge || bottom < view.y + edge) return null;
	if (near) consider({ x: Math.max(view.x + edge, Math.min(near.x, right)), y: Math.max(view.y + edge, Math.min(near.y, bottom)) });
	for (let y = view.y + edge; y <= bottom; y += step) {
		for (let x = view.x + edge; x <= right; x += step) {
			consider({ x, y });
			if (best && !near) return best;
		}
	}
	return best;
}
