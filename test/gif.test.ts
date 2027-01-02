import { describe, expect, it } from 'vitest';
import { GifWriter, redact, toGif, type GifContext } from '../src/core/index.js';
import { FAKE, make } from './helpers.js';

interface Picture { x: number; y: number; w: number; h: number; delay: number; colours: number; screen: Uint32Array }

/** Reads a GIF the way a viewer does, so the writer is checked against the format and not against itself. */
function decode(gif: Uint8Array) {
  const short = (i: number) => gif[i] | (gif[i + 1] << 8);
  expect(String.fromCharCode(...gif.slice(0, 6))).toBe('GIF89a');
  const [width, height] = [short(6), short(8)];
  const screen = new Uint32Array(width * height);
  const pictures: Picture[] = [];
  let at = 13;
  let delay = 0;
  let loops = false;
  const blocks = () => {
    const data: number[] = [];
    while (gif[at]) {
      data.push(...gif.slice(at + 1, at + 1 + gif[at]));
      at += gif[at] + 1;
    }
    at++;
    return data;
  };
  while (gif[at] !== 0x3b) {
    expect(at).toBeLessThan(gif.length);
    if (gif[at] === 0x21) {
      const label = gif[at + 1];
      at += 2;
      if (label === 0xf9) delay = short(at + 2);
      const data = blocks();
      if (label === 0xff) loops = String.fromCharCode(...data.slice(0, 11)) === 'NETSCAPE2.0';
      continue;
    }
    expect(gif[at]).toBe(0x2c);
    const [x, y, w, h] = [short(at + 1), short(at + 3), short(at + 5), short(at + 7)];
    const colours = 2 << (gif[at + 9] & 7);
    const table = gif.slice(at + 10, at + 10 + colours * 3);
    at += 10 + colours * 3;
    const minimum = gif[at++];
    const data = blocks();
    const clear = 1 << minimum;
    let list: number[][] = [];
    let bits = minimum + 1;
    let previous: number[] | undefined;
    const out: number[] = [];
    for (let p = 0; ; p += 0) {
      let code = 0;
      for (let b = 0; b < bits; b++, p++) code |= ((data[p >> 3] >> (p & 7)) & 1) << b;
      if (code === clear) {
        list = Array.from({ length: clear + 2 }, (_, i) => [i]);
        bits = minimum + 1;
        previous = undefined;
        continue;
      }
      if (code === clear + 1) break;
      const entry: number[] = list[code] ?? [...previous!, previous![0]];
      for (const v of entry) out.push(v);
      if (previous && list.length < 4096) list.push([...previous, entry[0]]);
      if (list.length === 1 << bits && bits < 12) bits++;
      previous = entry;
    }
    expect(out).toHaveLength(w * h);
    out.forEach((c, i) => (screen[(y + Math.floor(i / w)) * width + x + (i % w)] = (0xff000000 | table[c * 3] | (table[c * 3 + 1] << 8) | (table[c * 3 + 2] << 16)) >>> 0));
    pictures.push({ x, y, w, h, delay, colours, screen: screen.slice() });
  }
  return { width, height, loops, pictures };
}

const rgba = (pixels: Uint32Array) => new Uint8ClampedArray(pixels.slice().buffer);
const noise = (n: number, seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;

describe('GIF writer', () => {
  it('gives back the same pixels, whatever the number of colours', () => {
    for (const [colours, size] of [[1, 3], [2, 20], [3, 20], [5, 60], [256, 160]]) {
      const next = noise(colours, 7);
      const a = Uint32Array.from({ length: size * size }, () => (0xff000000 | (next() * 65537 + 3)) >>> 0);
      const w = new GifWriter(size, size);
      w.add(rgba(a), 10);
      const { pictures } = decode(w.finish());
      expect(pictures[0].screen, `${colours} colours`).toEqual(a);
    }
  });
  it('stores only the part that changed', () => {
    const a = new Uint32Array(40 * 30).fill(0xff101010);
    const b = a.slice();
    b[5 * 40 + 7] = b[9 * 40 + 12] = 0xff0000ff;
    const w = new GifWriter(40, 30);
    w.add(rgba(a), 10);
    w.add(rgba(b), 20);
    const { pictures, loops } = decode(w.finish());
    expect(loops).toBe(true);
    expect(pictures).toHaveLength(2);
    expect(pictures[1]).toMatchObject({ x: 7, y: 5, w: 6, h: 5, delay: 20 });
    expect(pictures[1].screen).toEqual(b);
  });
  it('makes the last picture longer when nothing changed', () => {
    const a = new Uint32Array(4).fill(0xff101010);
    const w = new GifWriter(2, 2);
    w.add(rgba(a), 10);
    w.add(rgba(a), 25);
    const { pictures } = decode(w.finish());
    expect(pictures.map((p) => p.delay)).toEqual([35]);
  });
  it('keeps the most used colours exact when there are more than 256', () => {
    const a = Uint32Array.from({ length: 1000 }, (_, i) => (0xff000000 | (i < 600 ? 0x181d14 : i * 7919)) >>> 0);
    const w = new GifWriter(100, 10);
    w.add(rgba(a), 10);
    const [p] = decode(w.finish()).pictures;
    expect(p.colours).toBe(256);
    expect(p.screen.slice(0, 600)).toEqual(a.slice(0, 600));
  });
  it('refuses a picture of the wrong size', () => {
    expect(() => new GifWriter(2, 2).add(new Uint8ClampedArray(4), 1)).toThrow(/wrong size/);
    expect(() => new GifWriter(70000, 2)).toThrow(/too large/);
  });
});

/** A canvas that paints each letter as a block whose colour depends on the letter, and remembers what was written. */
function fakeCanvas(log: string[] = []) {
  const rgb = (c: unknown) => { const n = parseInt(String(c).slice(1), 16); return (0xff000000 | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0; };
  return (width: number, height: number): GifContext => {
    const px = new Uint32Array(width * height);
    const fill = (x: number, y: number, w: number, h: number, c: number) => { for (let j = y; j < y + h; j++) px.fill(c, j * width + x, j * width + x + w); };
    return {
      fillStyle: '#000000', font: '', globalAlpha: 1, textBaseline: '',
      fillRect(x, y, w, h) { fill(x, y, w, h, rgb(this.fillStyle)); },
      fillText(t, x, y) { log.push(t); fill(x + 1, y - 9, 4, 1 + (t.codePointAt(0)! % 9), rgb(this.fillStyle)); },
      getImageData: () => ({ data: rgba(px) }),
    };
  };
}

describe('animated GIF', () => {
  it('has one picture for each change, for as long as the recording shows it', async () => {
    const r = await toGif(make([[1, 'o', 'one'], [2.5, 'o', '\r\ntwo'], [3, 'o', ''], [4, 'o', '\r\n\x1b[41mthree']]), fakeCanvas(), { endPause: 2 });
    const { width, height, pictures } = decode(r.gif);
    expect([width, height]).toEqual([40 * 10 + 24, 8 * 20 + 24]);
    expect(r.frames).toBe(4);
    expect(pictures.map((p) => p.delay)).toEqual([100, 150, 150, 200]);
    // The red background of "three": five cells on the third row.
    const at = (x: number, y: number) => pictures[3].screen[y * width + x].toString(16);
    expect(at(12, 12 + 40)).toBe('ff0000cc');
    expect(at(12 + 50, 12 + 40)).toBe('ff1d1814');
  });
  it('draws each letter in its own column and the styles', async () => {
    const places: [string, number, string, number][] = [];
    const canvas = (w: number, h: number) => {
      const c = fakeCanvas()(w, h);
      return Object.assign(c, { fillText(this: GifContext, t: string, x: number) { places.push([t, (x - 12) / 10, this.font.split(' 16px')[0], this.globalAlpha]); } });
    };
    await toGif(make([[0, 'o', 'a b\x1b[1mc\x1b[0;2md\x1b[0m日']]), canvas);
    expect(places.map(([t, x]) => [t, x])).toEqual([['a', 0], ['b', 2], ['c', 3], ['d', 4], ['日', 5]]);
    expect(places[2][2]).toBe('bold');
    expect(places[3][3]).toBe(0.6);
  });
  it('lowers the rate to stay under the limit', async () => {
    const events = Array.from({ length: 200 }, (_, i): [number, string, unknown] => [i * 0.1, 'o', `\r\n${i}`]);
    const r = await toGif(make(events), fakeCanvas(), { maxFrames: 20 });
    expect(r.frames).toBeLessThanOrEqual(20);
    expect(r.fps).toBeLessThan(10);
  });
  it('never paints a secret that was scrubbed', async () => {
    const typed = [...FAKE.aws].map((ch, i): [number, string, unknown] => [i * 0.3, 'o', ch]);
    const before: string[] = [];
    const after: string[] = [];
    await toGif(make(typed), fakeCanvas(before));
    await toGif(redact(make(typed)).cast, fakeCanvas(after));
    expect(before.join('')).toContain(FAKE.aws);
    expect(new Set(after)).toEqual(new Set(['*']));
  });
});
