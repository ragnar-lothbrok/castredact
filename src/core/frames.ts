import { limitIdle } from './edit.js';
import { duration } from './format.js';
import { Screen, type Run } from './screen.js';
import { parseSize } from './size.js';
import type { Cast } from './types.js';

/** Settings shared by the animated pictures. */
export interface FrameOptions {
  /** Most pictures per second. Default 10. Lower gives a smaller file. */
  fps?: number;
  /** Most pictures in the file. The rate is lowered to stay under it. Default 1200. */
  maxFrames?: number;
  /** Seconds to show the last picture before starting again. Default 2. */
  endPause?: number;
}

export interface Frame {
  time: number;
  rows: Run[][];
  /** One text per row. Equal texts mean that the rows look the same. */
  keys: string[];
}

export interface Frames {
  frames: Frame[];
  /** The rate that was used, which is lower than asked for when the recording is long. */
  fps: number;
  /** The largest size the terminal had. */
  cols: number;
  rows: number;
  /** Length of the recording in seconds, with pauses shortened when the file asks for it. */
  total: number;
  endPause: number;
}

const TANGO = ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf', '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'];
const HEX = /^#[0-9a-f]{6}$/i;

/** Turns the colour of a Run into #rrggbb, with the colours of the recording when it has them. */
export function palette(cast: Cast) {
  const theme = cast.header.theme;
  const ok = theme && HEX.test(theme.fg) && HEX.test(theme.bg);
  const given = ok ? String(theme.palette ?? '').split(':') : [];
  const base = TANGO.map((c, i) => (HEX.test(given[i] ?? '') ? given[i] : HEX.test(given[i - 8] ?? '') ? given[i - 8] : c));
  const fg = ok ? theme.fg : '#dfe5ea';
  const bg = ok ? theme.bg : '#14181d';
  const level = (n: number) => (n ? 55 + n * 40 : 0);
  const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return (c: string, isFg: boolean): string => {
    if (c === '') return isFg ? fg : bg;
    if (c === 'fg') return fg;
    if (c === 'bg') return bg;
    if (c[0] === '#') return c;
    const n = Number(c);
    if (n < 16) return base[n];
    if (n < 232) return hex(level(Math.floor((n - 16) / 36)), level(Math.floor(((n - 16) % 36) / 6)), level((n - 16) % 6));
    const grey = 8 + (n - 232) * 10;
    return hex(grey, grey, grey);
  };
}

/** Play the recording and collect one picture for every change of the screen that can be seen. */
export async function collectFrames(cast: Cast, options: FrameOptions, key: (row: Run[]) => string): Promise<Frames> {
  const maxFrames = Math.max(2, options.maxFrames ?? 1200);
  const endPause = Math.max(0, options.endPause ?? 2);
  let fps = Math.min(30, Math.max(0.5, options.fps ?? 10));
  if (!Number.isFinite(fps)) throw new RangeError('The rate must be a number of pictures per second.');
  // Players shorten long pauses when the recording asks for it, so do the same.
  const source = cast.header.idleTimeLimit ? limitIdle(cast, cast.header.idleTimeLimit) : cast;

  let { cols, rows } = cast.header;
  for (const e of source.events) {
    const size = e.code === 'r' ? parseSize(e.data) : undefined;
    if (size) [cols, rows] = [Math.max(cols, size.cols), Math.max(rows, size.rows)];
  }
  const changes = source.events.filter((e) => e.code === 'o' || e.code === 'r');

  let frames: Frame[] = [];
  for (;;) {
    frames = [];
    const screen = new Screen(cast);
    const capture = (time: number) => {
      const runs = screen.runs();
      const keys = runs.map(key);
      const last = frames.at(-1);
      if (last && last.keys.length === keys.length && last.keys.every((k, i) => k === keys[i])) return;
      frames.push({ time, rows: runs, keys });
    };
    capture(0);
    for (let i = 0; i < changes.length && frames.length <= maxFrames; ) {
      // Everything inside one slice of time becomes one picture.
      const until = Math.floor(changes[i].time * fps + 1e-9) / fps + 1 / fps;
      let j = i;
      while (j < changes.length && changes[j].time < until) j++;
      await screen.play(changes.slice(i, j));
      capture(changes[j - 1].time);
      i = j;
    }
    screen.dispose();
    if (frames.length <= maxFrames || fps <= 0.5) break;
    fps = Math.max(0.5, fps / 2);
  }
  if (frames.length > 1 && frames[1].time === 0) frames.shift();
  return { frames, fps, cols, rows, total: duration(source), endPause };
}
