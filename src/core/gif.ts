import { collectFrames, palette, type FrameOptions } from './frames.js';
import type { Run } from './screen.js';
import type { Cast } from './types.js';

/** The part of a canvas drawing context that is needed. A 2D context of a browser canvas fits. */
export interface GifContext {
  fillStyle: unknown;
  font: string;
  globalAlpha: number;
  textBaseline: string;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray };
}

export interface GifResult {
  gif: Uint8Array;
  frames: number;
  fps: number;
}

const CELL = 10;
const LINE = 20;
const PAD = 12;
const FONT = '16px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

/** Writes an animated GIF picture by picture. Only the part that changed is stored each time. */
export class GifWriter {
  private out = new Uint8Array(1 << 16);
  private size = 0;
  private last: Uint32Array | undefined;
  /** Place of the delay of the latest picture, so a picture that adds nothing can lengthen it. */
  private delayAt = 0;
  private delay = 0;

  constructor(private readonly width: number, private readonly height: number) {
    if (!(width > 0 && height > 0 && width < 65536 && height < 65536)) throw new RangeError('The picture is too large for a GIF.');
    this.text('GIF89a');
    this.short(width);
    this.short(height);
    this.bytes([0x70, 0, 0]); // No shared colour table: every picture brings its own.
    this.bytes([0x21, 0xff, 11]);
    this.text('NETSCAPE2.0');
    this.bytes([3, 1, 0, 0, 0]); // Start again for ever.
  }

  /** Add a picture of width x height pixels, four bytes each, shown for so many hundredths of a second. */
  add(rgba: Uint8ClampedArray, hundredths: number) {
    const { width, height } = this;
    if (rgba.length !== width * height * 4) throw new RangeError('The picture has the wrong size.');
    const pixels = new Uint32Array(rgba.slice().buffer);
    let [left, top, right, bottom] = [width, height, -1, -1];
    if (!this.last) [left, top, right, bottom] = [0, 0, width - 1, height - 1];
    else
      for (let y = 0, i = 0; y < height; y++)
        for (let x = 0; x < width; x++, i++)
          if (pixels[i] !== this.last[i]) {
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            bottom = y;
          }
    if (right < 0) return this.setDelay(this.delay + hundredths);
    this.last = pixels;

    const w = right - left + 1;
    const h = bottom - top + 1;
    const part = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) part.set(pixels.subarray((top + y) * width + left, (top + y) * width + left + w), y * w);
    const { colours, indexes } = reduce(part);
    let bits = 1;
    while (1 << bits < colours.length) bits++;

    this.bytes([0x21, 0xf9, 4, 0x04]);
    this.delayAt = this.size;
    this.bytes([0, 0, 0, 0]);
    this.setDelay(hundredths);
    this.bytes([0x2c]);
    for (const n of [left, top, w, h]) this.short(n);
    this.bytes([0x80 | (bits - 1)]);
    const table = new Uint8Array(3 << bits);
    colours.forEach((c, i) => table.set([c & 255, (c >> 8) & 255, (c >> 16) & 255], i * 3));
    this.bytes(table);
    this.compress(indexes, Math.max(2, bits));
  }

  finish(): Uint8Array {
    this.bytes([0x3b]);
    return this.out.slice(0, this.size);
  }

  private setDelay(hundredths: number) {
    // Browsers play anything below two hundredths slowly, so that is the shortest.
    this.delay = Math.min(65535, Math.max(2, Math.round(hundredths)));
    this.out[this.delayAt] = this.delay & 255;
    this.out[this.delayAt + 1] = this.delay >> 8;
  }

  private bytes(list: ArrayLike<number>) {
    if (this.size + list.length > this.out.length) {
      const bigger = new Uint8Array(Math.max(this.out.length * 2, this.size + list.length));
      bigger.set(this.out);
      this.out = bigger;
    }
    this.out.set(list, this.size);
    this.size += list.length;
  }

  private short(n: number) {
    this.bytes([n & 255, n >> 8]);
  }

  private text(s: string) {
    this.bytes([...s].map((c) => c.charCodeAt(0)));
  }

  /** LZW, as the format asks for, in blocks of at most 255 bytes. */
  private compress(indexes: Uint8Array, minimum: number) {
    this.bytes([minimum]);
    const clear = 1 << minimum;
    let block: number[] = [];
    let held = 0;
    let heldBits = 0;
    let bits = minimum + 1;
    const flush = () => {
      if (block.length) this.bytes([block.length, ...block]);
      block = [];
    };
    const emit = (code: number) => {
      held |= code << heldBits;
      heldBits += bits;
      while (heldBits >= 8) {
        block.push(held & 255);
        if (block.length === 255) flush();
        held >>>= 8;
        heldBits -= 8;
      }
    };
    const known = new Map<number, number>();
    let next = clear + 2;
    emit(clear);
    let code = indexes[0];
    for (let i = 1; i < indexes.length; i++) {
      const key = (code << 8) | indexes[i];
      const longer = known.get(key);
      if (longer !== undefined) {
        code = longer;
        continue;
      }
      emit(code);
      if (next < 4096) {
        if (next === 1 << bits) bits++;
        known.set(key, next++);
      } else {
        emit(clear);
        known.clear();
        next = clear + 2;
        bits = minimum + 1;
      }
      code = indexes[i];
    }
    emit(code);
    // The reader adds one more entry after that code, which can make the codes longer.
    if (next < 4096 && next === 1 << bits) bits++;
    emit(clear + 1);
    if (heldBits) block.push(held & 255);
    flush();
    this.bytes([0]);
  }
}

/** At most 256 colours. The most used ones stay exact, and the others become the nearest of those. */
function reduce(pixels: Uint32Array): { colours: number[]; indexes: Uint8Array } {
  const count = new Map<number, number>();
  for (const p of pixels) count.set(p, (count.get(p) ?? 0) + 1);
  const all = [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const colours = all.slice(0, 256);
  const place = new Map(colours.map((c, i) => [c, i]));
  for (const c of all.slice(256)) {
    let best = 0;
    let least = Infinity;
    colours.forEach((k, i) => {
      const d = ((c & 255) - (k & 255)) ** 2 + (((c >> 8) & 255) - ((k >> 8) & 255)) ** 2 + (((c >> 16) & 255) - ((k >> 16) & 255)) ** 2;
      if (d < least) [least, best] = [d, i];
    });
    place.set(c, best);
  }
  return { colours, indexes: Uint8Array.from(pixels, (p) => place.get(p)!) };
}

function drawRow(g: GifContext, row: Run[], y: number, colour: ReturnType<typeof palette>) {
  for (const run of row) {
    const x = PAD + run.x * CELL;
    if (run.bg !== '') {
      g.fillStyle = colour(run.bg, false);
      g.fillRect(x, y, run.width * CELL, LINE);
    }
    const marks = run.style.includes('u') || run.style.includes('s');
    if (!run.text.trim() && !marks) continue;
    g.fillStyle = colour(run.fg, true);
    g.font = `${run.style.includes('i') ? 'italic ' : ''}${run.style.includes('b') ? 'bold ' : ''}${FONT}`;
    g.globalAlpha = run.style.includes('d') ? 0.6 : 1;
    const letters = [...run.text];
    // One letter at a time keeps the columns straight, whatever the width of the font.
    if (letters.length === run.width) letters.forEach((c, i) => c !== ' ' && g.fillText(c, x + i * CELL, y + 15));
    else g.fillText(run.text, x, y + 15);
    if (run.style.includes('u')) g.fillRect(x, y + 17, run.width * CELL, 1);
    if (run.style.includes('s')) g.fillRect(x, y + 10, run.width * CELL, 1);
    g.globalAlpha = 1;
  }
}

/**
 * Draw the recording as an animated GIF. Letters have to be painted for this, so the caller gives a
 * function that makes a canvas of the asked size and returns its drawing context.
 */
export async function toGif(cast: Cast, canvas: (width: number, height: number) => GifContext, options: FrameOptions = {}): Promise<GifResult> {
  const colour = palette(cast);
  const { frames, fps, cols, rows, total, endPause } = await collectFrames(cast, { maxFrames: 600, ...options }, (row) => JSON.stringify(row));
  const width = cols * CELL + PAD * 2;
  const height = rows * LINE + PAD * 2;
  const writer = new GifWriter(width, height);
  const g = canvas(width, height);
  g.textBaseline = 'alphabetic';
  for (const [i, frame] of frames.entries()) {
    g.fillStyle = colour('', false);
    g.fillRect(0, 0, width, height);
    frame.rows.forEach((row, y) => drawRow(g, row, PAD + y * LINE, colour));
    // Rounding the moments and not the lengths keeps a long recording in time.
    const from = i ? Math.round(frame.time * 100) : 0;
    const to = Math.round((frames[i + 1]?.time ?? total + endPause) * 100);
    writer.add(g.getImageData(0, 0, width, height).data, to - from);
    // Let the page breathe during a long export.
    if (i % 10 === 9) await new Promise((done) => setTimeout(done));
  }
  return { gif: writer.finish(), frames: frames.length, fps };
}
