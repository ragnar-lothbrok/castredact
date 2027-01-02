import { collectFrames, palette, type FrameOptions } from './frames.js';
import type { Run } from './screen.js';
import type { Cast } from './types.js';

export type SvgOptions = FrameOptions;

export interface SvgResult {
  svg: string;
  frames: number;
  /** The rate that was used, which is lower than asked for when the recording is long. */
  fps: number;
}

const CELL = 8.4;
const LINE = 18;
const PAD = 12;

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
  const colour = palette(cast);
  const { frames, fps, cols, rows, total, endPause } = await collectFrames(cast, options, (row) => drawRow(row, colour));
  const symbols = new Map<string, number>();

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
      const uses = f.keys.map((r, y) => (r ? `<use href="#r${id(r)}" y="${y * LINE}"/>` : '')).join('');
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
