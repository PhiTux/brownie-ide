// The browser's fonts for Tk (web/tk/font.c). A font is named by its family,
// size in pixels, 1 if bold, and 1 if italic: "Arial|12|0|0".

/** Of a text: where its picture begins, seen from the left end of its base line, its size, and whether it has its own colors. */
const HEAD = 5;

export class Fonts {
	#canvas = new OffscreenCanvas(256, 64);
	#context = this.#canvas.getContext('2d', { willReadFrequently: true })!;
	#names = new Map<string, string>();
	#fixed = new Map<string, boolean>();
	#font = '';

	#use(font: string) {
		if (this.#font === font) return;
		this.#font = font;
		let name = this.#names.get(font);
		if (!name) {
			const [family, size, bold, italic] = font.split('|');
			const general = /courier|mono|consol|fixed|menlo|terminal/i.test(family) ? 'monospace' : /times|georgia|garamond|serif|roman|cambria|palatino/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans-serif';
			name = `${italic === '1' ? 'italic ' : ''}${bold === '1' ? 'bold ' : ''}${size}px ${family === general ? '' : `"${family}", `}${general}`;
			this.#names.set(font, name);
		}
		this.#set(name);
	}
	#set(name: string) {
		const context = this.#context;
		context.font = name;
		// So that a text is as wide as its letters together.
		context.fontKerning = 'none';
		context.textRendering = 'optimizeSpeed';
		context.textBaseline = 'alphabetic';
	}

	advance(font: string, code: number): number {
		// Control characters take no space.
		if (code < 32) return 0;
		return this.#width(font, String.fromCodePoint(code));
	}
	/** Tk counts the width of its fields in digits of whole pixels. So these have that, and all letters of a font where they are equally wide. */
	#width(font: string, letter: string): number {
		this.#use(font);
		const { width } = this.#context.measureText(letter);
		return this.#isFixed(font) || (letter >= '0' && letter <= '9') ? Math.round(width) : width;
	}
	#isFixed(font: string): boolean {
		let fixed = this.#fixed.get(font);
		if (fixed === undefined) this.#fixed.set(font, (fixed = this.#context.measureText('i').width === this.#context.measureText('W').width));
		return fixed;
	}
	/** The parts of a text that are drawn on their own, and where each begins. */
	#parts(font: string, text: string): [string, number][] {
		const fixed = this.#isFixed(font);
		// Not what belongs together: accents, scripts whose letters change next to each other, and pictures made of others.
		if ((!fixed && !/\d/.test(text)) || /[\u0300-\u036f\u0590-\u0fff\u200d\ufe0f]/.test(text)) return [[text, 0]];
		let x = 0;
		return (fixed ? [...text] : text.split(/(\d)/)).filter(Boolean).map((part) => {
			const at = x;
			x += part.length > 1 && !fixed ? this.#context.measureText(part).width : this.#width(font, part);
			return [part, at];
		});
	}

	/** Ascent, descent, and whether all letters have the same width. */
	metrics(font: string): number[] {
		this.#use(font);
		const context = this.#context;
		const m = context.measureText('Mg');
		return [Math.round(m.fontBoundingBoxAscent), Math.round(m.fontBoundingBoxDescent), this.#isFixed(font) ? 1 : 0];
	}

	/** Five numbers as described above, then a byte for each pixel, or four. null: there is nothing to see. */
	draw(font: string, text: string, angle: number): Uint8Array | null {
		this.#use(font);
		const context = this.#context;
		const m = context.measureText(text);
		const parts = this.#parts(font, text);
		const last = parts.at(-1)!;
		const right = parts.length > 1 ? Math.max(m.actualBoundingBoxRight, last[1] + context.measureText(last[0]).actualBoundingBoxRight) : m.actualBoundingBoxRight;
		const box = [-m.actualBoundingBoxLeft - 1, -m.actualBoundingBoxAscent - 1, right + 2, m.actualBoundingBoxDescent + 1];
		const turn = (-angle * Math.PI) / 180;
		const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
		const corners = [0, 2].flatMap((i) => [1, 3].map((j) => [box[i] * cos - box[j] * sin, box[i] * sin + box[j] * cos]));
		const [xs, ys] = [0, 1].map((axis) => corners.map((corner) => corner[axis]));
		const [x, y] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys))];
		const [width, height] = [Math.ceil(Math.max(...xs)) - x, Math.ceil(Math.max(...ys)) - y];
		if (!(width > 0 && height > 0 && width < 16000 && height < 16000)) return null;
		if (this.#canvas.width < width || this.#canvas.height < height) {
			this.#canvas.width = Math.max(width, this.#canvas.width);
			this.#canvas.height = Math.max(height, this.#canvas.height);
			this.#font = '';
			this.#use(font);
		}
		if (angle) context.setTransform(cos, sin, -sin, cos, -x, -y);
		const pixels = (color: string) => {
			context.clearRect(0, 0, width, height);
			if (angle) context.setTransform(cos, sin, -sin, cos, -x, -y);
			context.fillStyle = color;
			for (const [part, at] of parts) context.fillText(part, angle ? at : at - x, angle ? 0 : -y);
			if (angle) context.setTransform(1, 0, 0, 1, 0, 0);
			return context.getImageData(0, 0, width, height).data;
		};
		const data = pixels('#000');
		let colored = false;
		if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text)) for (let i = 0; i < data.length && !colored; i += 4) colored = data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] > 0;
		if (colored) {
			// What is white now is a letter, and gets the color of the text instead of black.
			const white = pixels('#fff');
			for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] === 0 && white[i] === 0) data[i] = data[i + 1] = data[i + 2] = 1;
		}
		const all = new Uint8Array(4 * HEAD + (colored ? data.length : data.length / 4));
		new Int32Array(all.buffer, 0, HEAD).set([x, y, width, height, colored ? 1 : 0]);
		if (colored) all.set(data, 4 * HEAD);
		else for (let from = 3, to = 4 * HEAD; from < data.length; from += 4) all[to++] = data[from];
		return all;
	}
}
