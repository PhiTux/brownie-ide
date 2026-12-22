import { shortType } from '../java/values';
import type { Executable } from '../runtime/runtime';

/** "setze(int x, String name)" */
export function signature(member: Executable, name = member.name): string {
	const parameters = member.parameters.map((p, i) => {
		const type = shortType(p.genericType);
		return `${member.varArgs && i === member.parameters.length - 1 ? type.replace(/\[\]$/, '...') : type} ${p.name}`;
	});
	return `${name}(${parameters.join(', ')})`;
}
