import { charWidth } from './parser.js';

/**
 * A small terminal model that remembers which recorded character put each glyph on screen.
 * It exists only to find text, so it ignores colours and other styling.
 */
export interface Glyph {
  char: string;
  slot: number;
  offset: number;
  time: number;
  /** The glyph this one was drawn over in the same cell, or 0. */
  under: number;
}

interface Row {
  /** Glyph id per cell. 0 is blank and -1 is the right half of a wide character. */
  cells: Int32Array;
  /** The last glyph drawn in each cell, kept after the cell is erased. */
  history: Int32Array;
  dirty: boolean;
}

export type RowText = { text: string; ids: number[] };

export class Grid {
  readonly glyphs: Glyph[] = [{ char: '', slot: -1, offset: 0, time: 0, under: 0 }];
  private screen: Row[];
  private other: Row[] | undefined;
  private x = 0;
  private y = 0;
  private wrapNext = false;
  private top = 0;
  private bottom: number;
  private saved = { x: 0, y: 0 };
  private autowrap = true;
  private lastId = 0;

  constructor(private cols: number, private rows: number, private readonly onText: (row: RowText) => void) {
    this.screen = Array.from({ length: rows }, () => this.row());
    this.bottom = rows - 1;
  }

  private row(): Row {
    return { cells: new Int32Array(this.cols), history: new Int32Array(this.cols), dirty: false };
  }

  resize(cols: number, rows: number) {
    this.scan();
    const fit = (screen: Row[], drop: number) => {
      const out = screen.slice(drop).slice(0, rows);
      this.cols = cols;
      while (out.length < rows) out.push(this.row());
      return out.map((r) => {
        const n = this.row();
        n.cells.set(r.cells.subarray(0, cols));
        n.history.set(r.history.subarray(0, cols));
        return n;
      });
    };
    const drop = Math.max(0, this.y - rows + 1);
    this.screen = fit(this.screen, drop);
    if (this.other) this.other = fit(this.other, 0);
    this.rows = rows;
    this.y = Math.min(this.y - drop, rows - 1);
    this.x = Math.min(this.x, cols - 1);
    this.top = 0;
    this.bottom = rows - 1;
    this.wrapNext = false;
  }

  /** Report the text of every line that changed since the last scan. */
  scan() {
    for (let y = 0; y < this.rows; y++) if (this.screen[y].dirty) this.report(y);
  }

  private flowsOn(y: number): boolean {
    return y + 1 < this.rows && this.screen[y].cells[this.cols - 1] !== 0 && this.screen[y + 1].cells[0] > 0 && !/\s/.test(this.glyphs[this.screen[y + 1].cells[0]].char);
  }

  /** Report the line at y, together with the lines it wraps from and onto. */
  private report(y: number) {
    let start = y;
    while (start > 0 && this.flowsOn(start - 1)) start--;
    let end = y;
    while (this.flowsOn(end)) end++;
    let text = '';
    const ids: number[] = [];
    for (let r = start; r <= end; r++) {
      const row = this.screen[r];
      row.dirty = false;
      for (let x = 0; x < this.cols; x++) {
        const id = row.cells[x];
        if (id < 0) continue;
        const ch = id ? this.glyphs[id].char : ' ';
        text += ch;
        for (let i = 0; i < ch.length; i++) ids.push(id);
      }
    }
    const trimmed = text.trimEnd();
    if (trimmed) this.onText({ text: trimmed, ids });
  }

  print(char: string, slot: number, offset: number, time: number) {
    const w = charWidth(char);
    if (w === 0) return;
    this.glyphs.push({ char, slot, offset, time, under: 0 });
    this.put(this.glyphs.length - 1, w);
  }

  private put(id: number, w: number) {
    if (this.wrapNext && this.autowrap) {
      this.x = 0;
      this.lineFeed();
    }
    this.wrapNext = false;
    if (this.x + w > this.cols) {
      if (this.autowrap && w <= this.cols) {
        this.x = 0;
        this.lineFeed();
      } else this.x = Math.max(0, this.cols - w);
    }
    const row = this.screen[this.y];
    this.glyphs[id].under = row.history[this.x] === id ? 0 : row.history[this.x];
    for (let i = 0; i < w; i++) {
      row.cells[this.x + i] = i ? -1 : id;
      row.history[this.x + i] = id;
    }
    row.dirty = true;
    this.lastId = id;
    this.x += w;
    if (this.x >= this.cols) {
      this.x = this.cols - 1;
      this.wrapNext = true;
    }
  }

  private lineFeed() {
    if (this.y === this.bottom) this.scroll(this.top, this.bottom, 1);
    else if (this.y < this.rows - 1) this.y++;
  }

  /** Move lines up (n > 0) or down (n < 0) between top and bottom. */
  private scroll(top: number, bottom: number, n: number) {
    const count = Math.min(Math.abs(n), bottom - top + 1);
    const lost = n > 0 ? top : bottom - count + 1;
    for (let y = lost; y < lost + count; y++) if (this.screen[y].dirty) this.report(y);
    this.screen.splice(lost, count);
    const fresh = Array.from({ length: count }, () => this.row());
    this.screen.splice(n > 0 ? bottom - count + 1 : top, 0, ...fresh);
  }

  private erase(y: number, from: number, to: number) {
    const row = this.screen[y];
    if (!row) return;
    if (row.dirty) this.report(y);
    row.cells.fill(0, Math.max(0, from), Math.min(this.cols, to));
  }

  private move(x: number, y: number) {
    this.x = Math.max(0, Math.min(this.cols - 1, x));
    this.y = Math.max(0, Math.min(this.rows - 1, y));
    this.wrapNext = false;
  }

  control(code: number) {
    if (code === 8) this.move(this.x - 1, this.y);
    else if (code === 9) this.move((Math.floor(this.x / 8) + 1) * 8, this.y);
    else if (code === 10 || code === 11 || code === 12 || code === 0x84) {
      this.wrapNext = false;
      this.lineFeed();
    } else if (code === 13) this.move(0, this.y);
    else if (code === 0x85) {
      this.move(0, this.y);
      this.lineFeed();
    } else if (code === 0x8d) this.reverseIndex();
  }

  private reverseIndex() {
    if (this.y === this.top) this.scroll(this.top, this.bottom, -1);
    else this.move(this.x, this.y - 1);
  }

  esc(inter: string, final: string) {
    if (inter) return;
    if (final === 'D') this.lineFeed();
    else if (final === 'E') this.control(0x85);
    else if (final === 'M') this.reverseIndex();
    else if (final === '7') this.saved = { x: this.x, y: this.y };
    else if (final === '8') this.move(this.saved.x, this.saved.y);
    else if (final === 'c') {
      this.scan();
      this.other = undefined;
      this.screen = Array.from({ length: this.rows }, () => this.row());
      this.top = 0;
      this.bottom = this.rows - 1;
      this.autowrap = true;
      this.move(0, 0);
    }
  }

  csi(prefix: string, params: number[], inter: string, final: string) {
    if (inter) return;
    if (prefix) {
      if (prefix === '?' && (final === 'h' || final === 'l')) for (const p of params) this.privateMode(p, final === 'h');
      return;
    }
    const n = params[0] || 1;
    const { x, y } = this;
    switch (final) {
      case 'A': return this.move(x, Math.max(y >= this.top ? this.top : 0, y - n));
      case 'B': case 'e': return this.move(x, Math.min(y <= this.bottom ? this.bottom : this.rows - 1, y + n));
      case 'C': case 'a': return this.move(x + n, y);
      case 'D': return this.move(x - n, y);
      case 'E': return this.move(0, y + n);
      case 'F': return this.move(0, y - n);
      case 'G': case '`': return this.move(n - 1, y);
      case 'H': case 'f': return this.move((params[1] || 1) - 1, n - 1);
      case 'd': return this.move(x, n - 1);
      case 's': this.saved = { x, y }; return;
      case 'u': return this.move(this.saved.x, this.saved.y);
      case 'J': {
        const mode = params[0];
        if (mode === 0) this.erase(y, x, this.cols);
        if (mode === 1) this.erase(y, 0, x + 1);
        const from = mode === 0 ? y + 1 : 0;
        const to = mode === 1 ? y : this.rows;
        if (mode <= 2) for (let r = from; r < to; r++) this.erase(r, 0, this.cols);
        return;
      }
      case 'K':
        return this.erase(y, params[0] === 0 ? x : 0, params[0] === 1 ? x + 1 : this.cols);
      case 'X': return this.erase(y, x, x + n);
      case 'L': case 'M':
        if (y >= this.top && y <= this.bottom) this.scroll(y, this.bottom, final === 'M' ? n : -n);
        return;
      case 'S': return this.scroll(this.top, this.bottom, n);
      case 'T': return this.scroll(this.top, this.bottom, -n);
      case '@': case 'P': {
        const row = this.screen[y];
        if (row.dirty) this.report(y);
        const k = Math.min(n, this.cols - x);
        for (const a of [row.cells, row.history]) {
          if (final === '@') {
            a.copyWithin(x + k, x, this.cols - k);
            a.fill(0, x, x + k);
          } else {
            a.copyWithin(x, x + k);
            a.fill(0, this.cols - k);
          }
        }
        row.dirty = true;
        return;
      }
      case 'b':
        if (this.lastId) for (let i = 0; i < Math.min(n, this.cols * this.rows); i++) this.put(this.lastId, charWidth(this.glyphs[this.lastId].char));
        return;
      case 'r':
        this.top = n - 1;
        this.bottom = Math.min(this.rows, params[1] || this.rows) - 1;
        if (this.top >= this.bottom) {
          this.top = 0;
          this.bottom = this.rows - 1;
        }
        return this.move(0, 0);
    }
  }

  private privateMode(mode: number, on: boolean) {
    if (mode === 7) this.autowrap = on;
    if (mode !== 47 && mode !== 1047 && mode !== 1049) return;
    if (on && !this.other) {
      this.scan();
      if (mode === 1049) this.saved = { x: this.x, y: this.y };
      this.other = this.screen;
      this.screen = Array.from({ length: this.rows }, () => this.row());
    } else if (!on && this.other) {
      this.scan();
      this.screen = this.other;
      this.other = undefined;
      if (mode === 1049) this.move(this.saved.x, this.saved.y);
    }
  }
}
