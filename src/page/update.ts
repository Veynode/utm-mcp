import { Unzlib } from "fflate";

import type { Box } from "../messages";

/** What there is to draw, in the order it came. Colours are red, green, blue and alpha. */
export type Part =
  | (Box & { pixels: Uint8ClampedArray<ArrayBuffer> })
  | (Box & { color: string })
  | (Box & { jpeg: Uint8Array<ArrayBuffer> })
  | { size: { width: number; height: number } }
  /** `x` and `y`: the place in it that points. */
  | { cursor: Box & { pixels: Uint8ClampedArray<ArrayBuffer> } };

const RAW = 0;
const TIGHT = 7;
const SIZE = -308;
const CURSOR = -314;

/** Inflates one of the four streams, which go on from one rectangle to the next. */
class Stream {
  #parts: Uint8Array[] = [];
  readonly #zlib = new Unzlib((part) => void this.#parts.push(part));

  read(data: Uint8Array, length: number): Uint8Array {
    this.#zlib.push(data);
    const all = new Uint8Array(length);
    let at = 0;
    for (const part of this.#parts.splice(0)) {
      if (at + part.length > length) throw new Error("There is more of the picture than there should be");
      all.set(part, at);
      at += part.length;
    }
    if (at !== length) throw new Error("A piece of the picture is missing");
    return all;
  }
}

/** Reads the updates of a live screen. Each one counts on all before it. */
export class Updates {
  readonly #streams: (Stream | undefined)[] = [];
  #data = new Uint8Array(0) as Uint8Array<ArrayBuffer>;
  #at = 0;

  read(update: Uint8Array<ArrayBuffer>): Part[] {
    this.#data = update;
    this.#at = 0;
    const count = this.#number(2);
    const parts: Part[] = [];
    for (let nth = 0; nth < count; nth++) {
      const [x, y, width, height] = [this.#number(2), this.#number(2), this.#number(2), this.#number(2)];
      const box = { x, y, width, height };
      const encoding = this.#number(4) | 0;
      if (encoding === RAW) parts.push({ ...box, pixels: fromRaw(this.#take(width * height * 4)) });
      else if (encoding === TIGHT) parts.push(this.#tight(box));
      else if (encoding === SIZE) {
        const [screens = 0] = this.#take(4);
        this.#take(16 * screens);
        parts.push({ size: { width, height } });
      } else if (encoding === CURSOR) {
        this.#take(4);
        parts.push({ cursor: { ...box, pixels: fromBlue(this.#take(width * height * 4)) } });
      }
      // Any other says only that the server knows something, and has no data.
    }
    return parts;
  }

  #take(count: number): Uint8Array<ArrayBuffer> {
    const taken = this.#data.subarray(this.#at, this.#at + count);
    if (taken.length < count) throw new Error("The update breaks off");
    this.#at += count;
    return taken;
  }

  #number(bytes: number): number {
    return this.#take(bytes).reduce((sum, byte) => sum * 256 + byte, 0);
  }

  #length(): number {
    let length = 0;
    for (let nth = 0; nth < 3; nth++) {
      const byte = this.#number(1);
      length |= (nth < 2 ? byte & 0x7f : byte) << (7 * nth);
      if (byte < 0x80) break;
    }
    return length;
  }

  #tight(box: Box): Part {
    const control = this.#number(1);
    for (let nth = 0; nth < 4; nth++) if (control & (1 << nth)) this.#streams[nth] = undefined;
    const way = control >> 4;
    if (way === 8) return { ...box, color: `rgb(${this.#take(3).join(" ")})` };
    if (way === 9) return { ...box, jpeg: this.#take(this.#length()) };
    const filter = way & 4 ? this.#number(1) : 0;
    const { width, height } = box;
    if (filter === 1) {
      const count = this.#number(1) + 1;
      const palette = this.#take(count * 3);
      const line = count === 2 ? Math.ceil(width / 8) : width;
      return { ...box, pixels: fromPalette(this.#pixels(way & 3, line * height), palette, box, count === 2) };
    }
    const colors = this.#pixels(way & 3, width * height * 3);
    if (filter === 2) addGradient(colors, width);
    return { ...box, pixels: fromColors(colors) };
  }

  #pixels(stream: number, length: number): Uint8Array {
    // So little is not compressed.
    if (length < 12) return this.#take(length);
    return (this.#streams[stream] ??= new Stream()).read(this.#take(this.#length()), length);
  }
}

function fromColors(colors: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray((colors.length / 3) * 4);
  for (let from = 0, to = 0; from < colors.length; to += 4) {
    pixels[to] = colors[from++]!;
    pixels[to + 1] = colors[from++]!;
    pixels[to + 2] = colors[from++]!;
    pixels[to + 3] = 255;
  }
  return pixels;
}

/** `isBits`: there are two colours only, and a bit says which. Each line begins with a byte of its own. */
function fromPalette(data: Uint8Array, palette: Uint8Array, { width, height }: Box, isBits: boolean) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const line = isBits ? Math.ceil(width / 8) : width;
  for (let y = 0, to = 0; y < height; y++)
    for (let x = 0; x < width; x++, to += 4) {
      const which = isBits ? (data[y * line + (x >> 3)]! >> (7 - (x & 7))) & 1 : data[y * line + x]!;
      pixels[to] = palette[which * 3]!;
      pixels[to + 1] = palette[which * 3 + 1]!;
      pixels[to + 2] = palette[which * 3 + 2]!;
      pixels[to + 3] = 255;
    }
  return pixels;
}

/** Each colour came as how far it is from what those left, above and between them let expect. */
function addGradient(colors: Uint8Array, width: number): void {
  const line = width * 3;
  for (let at = 0; at < colors.length; at++) {
    const isFirst = at % line < 3;
    const left = isFirst ? 0 : colors[at - 3]!;
    const above = at < line ? 0 : colors[at - line]!;
    const between = isFirst || at < line ? 0 : colors[at - line - 3]!;
    colors[at] = colors[at]! + Math.max(0, Math.min(255, left + above - between));
  }
}

/** Blue comes first there, and nothing is said of how much one sees through it. All four at once, as it is much. */
function fromRaw(data: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(data);
  const all = new Uint32Array(pixels.buffer);
  for (let at = 0; at < all.length; at++) {
    const one = all[at]!;
    all[at] = 0xff000000 | (one & 0xff00) | ((one & 0xff) << 16) | ((one >> 16) & 0xff);
  }
  return pixels;
}

/** Blue comes first there. */
function fromBlue(data: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(data);
  for (let at = 0; at < pixels.length; at += 4) [pixels[at], pixels[at + 2]] = [pixels[at + 2]!, pixels[at]!];
  return pixels;
}
