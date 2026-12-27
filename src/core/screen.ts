import * as headless from '@xterm/headless';
import * as serialize from '@xterm/addon-serialize';
import type { Terminal as TerminalType, IBufferCell } from '@xterm/headless';
import { parseSize } from './size.js';
import type { Cast, CastEvent } from './types.js';

// Both packages are CommonJS in Node and ES modules in a bundler.
const pick = <T>(ns: unknown, name: string): T => {
  const m = ns as Record<string, unknown> & { default?: Record<string, unknown> };
  return (m[name] ?? m.default?.[name]) as T;
};
const Terminal = pick<typeof TerminalType>(headless, 'Terminal');
const SerializeAddon = pick<typeof serialize.SerializeAddon>(serialize, 'SerializeAddon');

/** Text on one row with the same look. Colours are '' for the default, a palette number, '#rrggbb', or 'fg'/'bg' when swapped. */
export interface Run {
  x: number;
  width: number;
  text: string;
  fg: string;
  bg: string;
  /** Letters for bold, italic, underline, dim and strikethrough. */
  style: string;
  wide: boolean;
}

/** A terminal without a display. Used to work out what the screen looks like at a point in time. */
export class Screen {
  private readonly term: TerminalType;
  private readonly addon: serialize.SerializeAddon;
  private cursorVisible = true;
  private region: { top: number; bottom: number } | undefined;
  private saved: { x: number; y: number; alt: boolean } | undefined;

  constructor(cast: Cast) {
    this.term = new Terminal({
      cols: cast.header.cols,
      rows: cast.header.rows,
      scrollback: 1000,
      allowProposedApi: true,
      logLevel: 'off',
    });
    this.addon = new SerializeAddon();
    this.term.loadAddon(this.addon as never);

    // Note the few bits of state that the serializer does not write out.
    const p = this.term.parser;
    const save = () => {
      const b = this.term.buffer.active;
      this.saved = { x: b.cursorX, y: b.cursorY, alt: b.type === 'alternate' };
      return false;
    };
    const privateMode = (on: boolean) => (params: (number | number[])[]) => {
      if (params.includes(25)) this.cursorVisible = on;
      return false;
    };
    p.registerEscHandler({ final: '7' }, save);
    p.registerCsiHandler({ final: 's' }, save);
    p.registerCsiHandler({ prefix: '?', final: 'h' }, privateMode(true));
    p.registerCsiHandler({ prefix: '?', final: 'l' }, privateMode(false));
    p.registerCsiHandler({ final: 'r' }, (params) => {
      const top = Number(params[0]) || 1;
      const bottom = Number(params[1]) || this.term.rows;
      this.region = top === 1 && bottom >= this.term.rows ? undefined : { top, bottom };
      return false;
    });
    p.registerEscHandler({ final: 'c' }, () => {
      this.cursorVisible = true;
      this.region = this.saved = undefined;
      return false;
    });
  }

  get cols() {
    return this.term.cols;
  }
  get rows() {
    return this.term.rows;
  }

  write(data: string): Promise<void> {
    return new Promise((done) => this.term.write(data, done));
  }

  /** Play events with no delay. Only output and resize events change the screen. */
  async play(events: Iterable<CastEvent>): Promise<void> {
    let text = '';
    const flush = async () => {
      if (text) await this.write(text);
      text = '';
    };
    for (const e of events) {
      if (e.code === 'o') text += e.data as string;
      const size = e.code === 'r' ? parseSize(e.data) : undefined;
      if (size) {
        await flush();
        this.term.resize(size.cols, size.rows);
        this.region = undefined;
      }
    }
    await flush();
  }

  /** Output that clears a terminal and draws this screen on it. Text that has scrolled away is not included. */
  snapshot(): string {
    const cup = (y: number, x: number) => `\x1b[${y + 1};${x + 1}H`;
    const b = this.term.buffer.active;
    // CAN ends any escape sequence left open before the cut, and RIS resets the terminal.
    let out = '\x18\x1bc' + this.addon.serialize({ scrollback: 0 });
    if (this.region) out += `\x1b[${this.region.top};${this.region.bottom}r` + cup(b.cursorY, b.cursorX);
    if (this.saved && this.saved.alt === (b.type === 'alternate')) {
      out += cup(this.saved.y, this.saved.x) + '\x1b7' + cup(b.cursorY, b.cursorX);
    }
    if (!this.cursorVisible) out += '\x1b[?25l';
    return out;
  }

  /** The visible rows as runs of text with the same colours and style, for drawing. */
  runs(): Run[][] {
    const b = this.term.buffer.active;
    const out: Run[][] = [];
    let cell: IBufferCell | undefined;
    const colour = (isDefault: boolean, isRgb: boolean, value: number) => (isDefault ? '' : isRgb ? `#${value.toString(16).padStart(6, '0')}` : String(value));
    for (let y = 0; y < this.rows; y++) {
      const line = b.getLine(b.baseY + y);
      const row: Run[] = [];
      for (let x = 0; x < this.cols; x++) {
        cell = line?.getCell(x, cell);
        const width = cell?.getWidth() ?? 0;
        if (!cell || !width) continue;
        let fg = colour(cell.isFgDefault(), cell.isFgRGB(), cell.getFgColor());
        let bg = colour(cell.isBgDefault(), cell.isBgRGB(), cell.getBgColor());
        const inverse = Boolean(cell.isInverse());
        if (inverse) [fg, bg] = [bg || 'bg', fg || 'fg'];
        const text = cell.isInvisible() ? ' ' : cell.getChars() || ' ';
        const style = [cell.isBold() ? 'b' : '', cell.isItalic() ? 'i' : '', cell.isUnderline() ? 'u' : '', cell.isDim() ? 'd' : '', cell.isStrikethrough() ? 's' : ''].join('');
        const last = row.at(-1);
        // Wide characters get a run of their own, so each one can be placed exactly.
        if (last && width === 1 && !last.wide && last.fg === fg && last.bg === bg && last.style === style && last.x + last.width === x) {
          last.text += text;
          last.width += 1;
        } else row.push({ x, width, text, fg, bg, style, wide: width > 1 });
      }
      out.push(row);
    }
    return out;
  }

  /** Every visible cell with its colours and style, plus the cursor. Equal strings mean equal screens. */
  fingerprint(): string {
    const b = this.term.buffer.active;
    const out: string[] = [`${b.type} ${this.cols}x${this.rows} ${b.cursorX},${b.cursorY} ${this.cursorVisible}`];
    let cell: IBufferCell | undefined;
    for (let y = 0; y < this.rows; y++) {
      const line = b.getLine(b.baseY + y);
      let row = '';
      let style = '';
      for (let x = 0; x < this.cols; x++) {
        cell = line?.getCell(x, cell);
        if (!cell) continue;
        const blank = !cell.getChars().trim() && !cell.isInverse() && !cell.isUnderline();
        const s = [
          blank ? '' : `${cell.getFgColorMode()}:${cell.getFgColor()}`,
          `${cell.getBgColorMode()}:${cell.getBgColor()}`,
          blank ? '' : [cell.isBold(), cell.isDim(), cell.isItalic(), cell.isUnderline(), cell.isInverse(), cell.isInvisible(), cell.isStrikethrough()].map(Number).join(''),
        ].join('/');
        if (s !== style) row += `{${(style = s)}}`;
        row += cell.getChars() || (cell.getWidth() ? ' ' : '');
      }
      out.push(row);
    }
    return out.join('\n');
  }

  /** The visible text, one string per row, with trailing spaces removed. */
  text(): string[] {
    const b = this.term.buffer.active;
    return Array.from({ length: this.rows }, (_, y) => b.getLine(b.baseY + y)?.translateToString(true) ?? '');
  }

  dispose() {
    this.term.dispose();
  }
}

/** The screen after every event up to and including `time`. */
export async function screenAt(cast: Cast, time = Infinity): Promise<Screen> {
  const screen = new Screen(cast);
  await screen.play(cast.events.filter((e) => e.time <= time));
  return screen;
}
