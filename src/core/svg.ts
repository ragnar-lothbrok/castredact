import { limitIdle } from './edit.js';
import { duration } from './format.js';
import { Screen, type Run } from './screen.js';
import { parseSize } from './size.js';
import type { Cast } from './types.js';

export interface SvgOptions {
  /** Most pictures per second. Default 10. Lower gives a smaller file. */
  fps?: number;
  /** Most pictures in the file. The rate is lowered to stay under it. Default 1200. */
  maxFrames?: number;
  /** Seconds to show the last picture before starting again. Default 2. */
  endPause?: number;
}

export interface SvgResult {
  svg: string;
  frames: number;
  /** The rate that was used, which is lower than asked for when the recording is long. */
  fps: number;
}

const TANGO = ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf', '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'];
const HEX = /^#[0-9a-f]{6}$/i;
const CELL = 8.4;
const LINE = 18;
const PAD = 12;

function palette(cast: Cast) {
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

// Characters that XML does not allow are dropped.
const xml = (s: string) => s.replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n: number) => String(Math.round(n * 100) / 100);

function drawRow(row: Run[], colour: ReturnType<typeof palette>): string {
  let out = '';
  for (const run of row) {
    const x = num(run.x * CELL);
    const w = num(run.width * CELL);
    if (run.bg !== '') out += `<rect x="${x}" width="${w}" height="${LINE}" fill="${colour(run.bg, false)}"/>`;
    if (!run.text.trim()) continue;
    const text = run.text.replace(/\s+$/, '');
    const length = num((run.wide ? run.width : [...text].length) * CELL);
    const look =
      (run.style.includes('b') ? ' font-weight="bold"' : '') +
      (run.style.includes('i') ? ' font-style="italic"' : '') +
      (run.style.includes('d') ? ' opacity="0.6"' : '') +
      (run.style.includes('u') || run.style.includes('s') ? ` text-decoration="${[run.style.includes('u') ? 'underline' : '', run.style.includes('s') ? 'line-through' : ''].join(' ').trim()}"` : '');
    const fill = run.fg === '' ? '' : ` fill="${colour(run.fg, true)}"`;
    out += `<text x="${x}" y="13" textLength="${length}" lengthAdjust="spacingAndGlyphs"${fill}${look}>${xml(text)}</text>`;
  }
  return out;
}

/**
 * Draw the recording as an animated SVG picture. It plays by itself in a browser and on pages
 * that show pictures, and needs no script. The cursor is not drawn.
 */
export async function toSvg(cast: Cast, options: SvgOptions = {}): Promise<SvgResult> {
  const maxFrames = Math.max(2, options.maxFrames ?? 1200);
  const endPause = Math.max(0, options.endPause ?? 2);
  let fps = Math.min(30, Math.max(0.5, options.fps ?? 10));
  if (!Number.isFinite(fps)) throw new RangeError('The rate must be a number of pictures per second.');
  // Players shorten long pauses when the recording asks for it, so do the same.
  const source = cast.header.idleTimeLimit ? limitIdle(cast, cast.header.idleTimeLimit) : cast;
  const total = duration(source);
  const colour = palette(cast);

  let cols = cast.header.cols;
  let rows = cast.header.rows;
  for (const e of source.events) {
    const size = e.code === 'r' ? parseSize(e.data) : undefined;
    if (size) [cols, rows] = [Math.max(cols, size.cols), Math.max(rows, size.rows)];
  }
  const changes = source.events.filter((e) => e.code === 'o' || e.code === 'r');

  let frames: { time: number; rows: string[] }[] = [];
  const symbols = new Map<string, number>();
  for (;;) {
    frames = [];
    symbols.clear();
    const screen = new Screen(cast);
    const capture = (time: number) => {
      const drawn = screen.runs().map((row) => drawRow(row, colour));
      const last = frames.at(-1);
      if (last && last.rows.length === drawn.length && last.rows.every((r, i) => r === drawn[i])) return;
      frames.push({ time, rows: drawn });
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
  if (frames[0].time === 0 && frames.length > 1 && frames[1].time === 0) frames.shift();

  const width = num(cols * CELL + PAD * 2);
  const height = num(rows * LINE + PAD * 2);
  const frameWidth = Math.ceil(cols * CELL + PAD * 2);
  const length = total + endPause || 1;
  const id = (markup: string) => {
    if (!symbols.has(markup)) symbols.set(markup, symbols.size);
    return symbols.get(markup)!;
  };
  const body = frames
    .map((f, i) => {
      const uses = f.rows.map((r, y) => (r ? `<use href="#r${id(r)}" y="${y * LINE}"/>` : '')).join('');
      return `<g transform="translate(${i * frameWidth + PAD},${PAD})">${uses}</g>`;
    })
    .join('\n');
  const defs = [...symbols].map(([markup, n]) => `<g id="r${n}">${markup}</g>`).join('\n');
  const steps = frames.map((f, i) => `${num((Math.min(f.time, total) / length) * 100)}%{transform:translateX(${-i * frameWidth}px)}`);
  if (frames.length === 1 || frames[0].time > 0) steps.unshift('0%{transform:translateX(0px)}');
  const title = xml(cast.header.title || 'Terminal recording');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${title}">
<title>${title}</title>
<style>
text{font-family:ui-monospace,Menlo,Consolas,"DejaVu Sans Mono","Liberation Mono",monospace;font-size:14px;white-space:pre}
.strip{animation:play ${num(length)}s step-end infinite}
@keyframes play{${[...new Set(steps)].join('')}}
@media (prefers-reduced-motion:reduce){.strip{animation-play-state:paused}}
</style>
<rect width="100%" height="100%" rx="6" fill="${colour('', false)}"/>
<defs>
${defs}
</defs>
<svg width="${width}" height="${height}">
<g class="strip" fill="${colour('', true)}" xml:space="preserve">
${body}
</g>
</svg>
</svg>
`;
  return { svg, frames: frames.length, fps };
}
