import type { Position } from '../project/bluej';

/** An arrow of the diagram as paths: closed at its end if it stands for inheritance. */
export function arrowPaths(from: Position, tip: Position, inherits: boolean): { line: string; head: string } {
	const { x, y } = tip;
	const length = Math.hypot(x - from.x, y - from.y) || 1;
	const [ux, uy] = [(x - from.x) / length, (y - from.y) / length];
	const [long, half] = inherits ? [15, 8] : [12, 6];
	const left = `${x - ux * long - uy * half} ${y - uy * long + ux * half}`;
	const right = `${x - ux * long + uy * half} ${y - uy * long - ux * half}`;
	const end = inherits ? `${x - ux * long} ${y - uy * long}` : `${x} ${y}`;
	return { line: `M${from.x} ${from.y} L${end}`, head: `M${left} L${x} ${y} L${right}${inherits ? 'Z' : ''}` };
}
