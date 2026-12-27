// Dragging projects and tasks into folders.

import type { Attachment } from 'svelte/attachments';

/** A type of its own, so that files and links from elsewhere aren't meant. */
export const TYPE = 'application/x-brownie';

/** The element can be dragged. The folder gets the id. */
export const movable =
	(id: string): Attachment<HTMLElement> =>
	(element) => {
		element.draggable = true;
		const start = (e: DragEvent) => {
			if (!e.dataTransfer) return;
			e.stopPropagation();
			e.dataTransfer.setData(TYPE, id);
			e.dataTransfer.effectAllowed = 'move';
			// The link in it would be shown instead of the card.
			const { left, top } = element.getBoundingClientRect();
			e.dataTransfer.setDragImage(element, e.clientX - left, e.clientY - top);
		};
		element.addEventListener('dragstart', start);
		return () => {
			element.draggable = false;
			element.removeEventListener('dragstart', start);
		};
	};

interface Target {
	drop: (id: string) => void;
	/** Something is over it, or no longer. */
	over: (is: boolean) => void;
}

/** Things can be dropped here. */
export const target =
	({ drop, over }: Target): Attachment<HTMLElement> =>
	(element) => {
		const handlers = {
			dragover: (e: DragEvent) => {
				if (!e.dataTransfer?.types.includes(TYPE)) return;
				e.preventDefault();
				e.dataTransfer.dropEffect = 'move';
				over(true);
			},
			dragleave: (e: DragEvent) => {
				if (!element.contains(e.relatedTarget as Node | null)) over(false);
			},
			drop: (e: DragEvent) => {
				const id = e.dataTransfer?.getData(TYPE);
				if (!id) return;
				e.preventDefault();
				over(false);
				drop(id);
			}
		};
		for (const [name, handler] of Object.entries(handlers)) element.addEventListener(name, handler as EventListener);
		return () => {
			for (const [name, handler] of Object.entries(handlers)) element.removeEventListener(name, handler as EventListener);
		};
	};
