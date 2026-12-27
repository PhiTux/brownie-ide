// The canvas of brownie_tk.py. Python says what has changed, and gets the
// pixels for the page. What does not change any more is drawn only once.

type Font = [family: string, size: number, bold: boolean, italic: boolean, underline: boolean, overstrike: boolean];

interface Item {
	kind: 'line' | 'polygon' | 'rectangle' | 'oval' | 'arc' | 'text' | 'image' | 'none';
	coords: number[];
	fill?: string;
	outline?: string;
	width?: number;
	capstyle?: string;
	joinstyle?: string;
	smooth?: string;
	arrow?: string;
	dash?: number[];
	start?: number;
	extent?: number;
	style?: string;
	text?: string;
	font?: Font;
	anchor?: string;
	justify?: string;
	angle?: number;
	image?: number;
	/** Since when it has been the same. */
	since: number;
}

interface Changes {
	clear?: boolean;
	size: [number, number];
	origin: [number, number];
	bg: string;
	/** For scrolling: axis, begin, length, and length of all. */
	bars: [number, number, number, number][];
	deleted: number[];
	items: [number, Item][];
	/** These are now the uppermost, in this order. */
	moved?: number[];
	order?: number[];
}

type Context = OffscreenCanvasRenderingContext2D;

const contextOf = (canvas: OffscreenCanvas) => canvas.getContext('2d', { willReadFrequently: true })!;
const ANCHORS: Record<string, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], w: [0, 0.5], center: [0.5, 0.5], e: [1, 0.5], sw: [0, 1], s: [0.5, 1], se: [1, 1] };
const CAPS: Record<string, CanvasLineCap> = { round: 'round', projecting: 'square' };

function fontOf([family, size, bold, italic]: Font): string {
	const general = /courier|mono|consol|fixed/i.test(family) ? 'monospace' : /times|georgia|garamond|serif|roman/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans-serif';
	const name = family && !/^Tk\w+Font$/.test(family) ? `"${family.replace(/["\\]/g, '')}", ` : '';
	return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${name}${general}`;
}

export class TkCanvas {
	#items = new Map<number, Item>();
	#images = new Map<number, OffscreenCanvas>();
	#canvas = new OffscreenCanvas(1, 1);
	#context = contextOf(this.#canvas);
	/** The first items, which have not changed for a while. */
	#base = new OffscreenCanvas(1, 1);
	#baseContext = contextOf(this.#base);
	#inBase = new Set<number>();
	#baseOf = '';
	#frame = 0;

	/** Draws what has changed. Returns the picture. */
	draw(changes: Changes): ImageData | null {
		if (changes.clear) {
			this.#items.clear();
			this.#images.clear();
			this.#baseOf = '';
			return null;
		}
		const items = this.#items;
		const frame = ++this.#frame;
		for (const number of changes.deleted) {
			items.delete(number);
			this.#touched(number);
		}
		for (const [number, item] of changes.items) {
			item.since = frame;
			items.set(number, item);
			this.#touched(number);
		}
		if (changes.order) {
			const all = new Map(items);
			items.clear();
			for (const number of changes.order) items.set(number, all.get(number)!);
			this.#baseOf = '';
		} else
			for (const number of changes.moved!) {
				const item = items.get(number)!;
				items.delete(number);
				items.set(number, item);
				this.#touched(number);
			}

		const [width, height] = changes.size;
		if (this.#canvas.width !== width || this.#canvas.height !== height) {
			for (const canvas of [this.#canvas, this.#base]) Object.assign(canvas, { width, height });
			this.#baseOf = '';
		}
		const [x, y] = changes.origin;
		const base = this.#baseContext;
		const shown = `${changes.bg} ${x} ${y}`;
		if (this.#baseOf !== shown) {
			this.#baseOf = shown;
			this.#inBase.clear();
			base.setTransform(1, 0, 0, 1, 0, 0);
			base.fillStyle = changes.bg;
			base.fillRect(0, 0, width, height);
		}
		const context = this.#context;
		base.setTransform(1, 0, 0, 1, -x, -y);
		let copied = false;
		for (const [number, item] of items) {
			if (this.#inBase.has(number)) continue;
			if (!copied && frame - item.since >= 2) {
				this.#paint(base, item);
				this.#inBase.add(number);
				continue;
			}
			if (!copied) this.#copy(-x, -y);
			copied = true;
			this.#paint(context, item);
		}
		if (!copied) this.#copy(-x, -y);
		context.setTransform(1, 0, 0, 1, 0, 0);
		for (const [axis, begin, length, all] of changes.bars) {
			const across = (axis ? width : height) - 12;
			const bar = (at: number, size: number, color: string, by: number) => {
				context.fillStyle = color;
				if (axis) context.fillRect(across + by, at, 12 - 2 * by, size);
				else context.fillRect(at, across + by, size, 12 - 2 * by);
			};
			bar(0, all, '#e6e6e6', 0);
			bar(begin, length, '#8a8a8a', 2);
		}
		return context.getImageData(0, 0, width, height);
	}

	#touched(number: number) {
		if (this.#inBase.has(number)) this.#baseOf = '';
	}

	#copy(x: number, y: number) {
		this.#context.setTransform(1, 0, 0, 1, 0, 0);
		this.#context.drawImage(this.#base, 0, 0);
		this.#context.setTransform(1, 0, 0, 1, x, y);
	}

	/** The last picture as red, green and blue. */
	pixels(): Uint8Array {
		const { width, height } = this.#canvas;
		const from = this.#context.getImageData(0, 0, width, height).data;
		const pixels = new Uint8Array(3 * width * height);
		for (let at = 0, to = 0; to < pixels.length; at += 4) {
			pixels[to++] = from[at];
			pixels[to++] = from[at + 1];
			pixels[to++] = from[at + 2];
		}
		return pixels;
	}

	picture(number: number, width: number, height: number, pixels: Uint8Array) {
		const canvas = new OffscreenCanvas(width, height);
		contextOf(canvas).putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
		this.#images.set(number, canvas);
	}

	#lines(context: Context, text: string, wrap: number): string[] {
		const lines = text.split('\n');
		if (!wrap) return lines;
		return lines.flatMap((line) => {
			const found = [''];
			for (const word of line.split(/(?<= )/)) {
				if (found.at(-1) && context.measureText((found.at(-1) + word).trimEnd()).width > wrap) found.push(word);
				else found[found.length - 1] += word;
			}
			return found;
		});
	}

	/** How large a text is. */
	measure(font: Font, text: string, wrap: number): [number, number] {
		const context = this.#context;
		context.font = fontOf(font);
		const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = context.measureText('x');
		const lines = this.#lines(context, text, wrap);
		return [Math.ceil(Math.max(...lines.map((line) => context.measureText(line).width))), Math.ceil(up + down) * lines.length];
	}

	#paint(context: Context, item: Item) {
		const { kind, coords } = item;
		if (kind === 'text') return this.#write(context, item);
		if (kind === 'image') {
			const image = this.#images.get(item.image!);
			if (!image) return;
			const [x, y] = ANCHORS[item.anchor!];
			return context.drawImage(image, Math.round(coords[0] - x * image.width), Math.round(coords[1] - y * image.height));
		}
		if (kind === 'none') return;
		const stroke = kind === 'line' ? item.fill : item.outline;
		const fill = kind === 'line' ? '' : item.fill;
		const width = Math.max(1, item.width!);
		context.lineWidth = width;
		context.lineCap = CAPS[item.capstyle!] ?? 'butt';
		context.lineJoin = (item.joinstyle as CanvasLineJoin) ?? 'miter';
		const [x1, y1, x2, y2] = coords;
		context.beginPath();
		if (kind === 'rectangle') context.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
		else if (kind === 'oval' || kind === 'arc') {
			const [x, y, a, b] = [(x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2];
			const from = (-(item.start ?? 0) * Math.PI) / 180;
			const by = (-(item.extent ?? 360) * Math.PI) / 180;
			if (kind === 'arc' && item.style === 'pieslice') context.moveTo(x, y);
			context.ellipse(x, y, a, b, 0, from, from + by, by < 0);
			if (kind === 'oval' || item.style !== 'arc') context.closePath();
		} else {
			if (kind === 'line' && coords.every((value, i) => value === coords[i % 2])) {
				// turtle draws its dots as lines without a length.
				if (stroke && context.lineCap === 'round') {
					context.fillStyle = stroke;
					context.arc(x1, y1, width / 2, 0, 2 * Math.PI);
					context.fill();
				}
				return;
			}
			this.#path(context, item);
		}
		if (fill && !(kind === 'arc' && item.style === 'arc')) {
			context.fillStyle = fill;
			context.fill('evenodd');
		}
		if (stroke) {
			context.strokeStyle = stroke;
			context.setLineDash(item.dash ?? []);
			context.stroke();
			context.setLineDash([]);
			if (kind === 'line' && item.arrow !== 'none') this.#arrows(context, item, stroke);
		}
	}

	#path(context: Context, { kind, coords, smooth }: Item) {
		const closed = kind === 'polygon';
		if (!coords.length) return;
		if (!smooth || ['0', 'False', 'false', ''].includes(smooth) || coords.length < 6) {
			context.moveTo(coords[0], coords[1]);
			for (let i = 2; i < coords.length; i += 2) context.lineTo(coords[i], coords[i + 1]);
			if (closed) context.closePath();
			return;
		}
		// Curves from the middle of one line to that of the next.
		const points = Array.from({ length: coords.length / 2 }, (_, i) => [coords[2 * i], coords[2 * i + 1]]);
		if (closed) points.push(points[0], points[1]);
		const middle = (i: number) => [(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2];
		const last = points.length - 1;
		const [x, y] = closed ? middle(0) : points[0];
		context.moveTo(x, y);
		for (let i = 1; i < last; i++) {
			const [toX, toY] = !closed && i === last - 1 ? points[last] : middle(i);
			context.quadraticCurveTo(points[i][0], points[i][1], toX, toY);
		}
	}

	#arrows(context: Context, { coords, arrow, width }: Item, color: string) {
		const head = (x: number, y: number, fromX: number, fromY: number) => {
			const angle = Math.atan2(y - fromY, x - fromX);
			const at = (along: number, across: number) => [x - along * Math.cos(angle) - across * Math.sin(angle), y - along * Math.sin(angle) + across * Math.cos(angle)] as const;
			const side = 3 + width! / 2;
			context.beginPath();
			context.moveTo(...at(-width! / 2, 0));
			context.lineTo(...at(10, side));
			context.lineTo(...at(8, 0));
			context.lineTo(...at(10, -side));
			context.fill();
		};
		context.fillStyle = color;
		const n = coords.length;
		if (arrow !== 'last') head(coords[0], coords[1], coords[2], coords[3]);
		if (arrow !== 'first') head(coords[n - 2], coords[n - 1], coords[n - 4], coords[n - 3]);
	}

	#write(context: Context, item: Item) {
		if (!item.fill) return;
		const [, size, , , underline, overstrike] = item.font!;
		context.font = fontOf(item.font!);
		context.fillStyle = item.fill;
		context.textBaseline = 'alphabetic';
		const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = context.measureText('x');
		const lines = this.#lines(context, item.text!, item.width!);
		const widths = lines.map((line) => context.measureText(line).width);
		const width = Math.max(...widths);
		const high = Math.ceil(up + down);
		const [across, along] = ANCHORS[item.anchor!];
		context.save();
		context.translate(item.coords[0], item.coords[1]);
		if (item.angle) context.rotate((-item.angle * Math.PI) / 180);
		context.translate(-across * width, -along * high * lines.length);
		lines.forEach((line, i) => {
			const x = (width - widths[i]) * (item.justify === 'center' ? 0.5 : item.justify === 'right' ? 1 : 0);
			const y = i * high + up;
			context.fillText(line, x, y);
			for (const at of [underline && size * 0.12, overstrike && -size * 0.28]) if (at !== false) context.fillRect(x, y + at, widths[i], Math.max(1, size / 14));
		});
		context.restore();
	}
}
