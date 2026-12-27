import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { parseSize } from '../src/core/size.js';
import type { Cast } from '../src/core/index.js';

/** Shows the recording at any point in time. */
export class Preview {
  private term: Terminal | undefined;
  private cast: Cast | undefined;
  private next = 0;
  private wanted = 0;
  private busy = false;
  private stale = false;

  constructor(private readonly box: HTMLElement, private readonly host: HTMLElement) {
    new ResizeObserver(() => this.fit()).observe(box);
  }

  load(cast: Cast) {
    const old = this.cast?.header;
    this.cast = cast;
    this.stale = true;
    if (this.term && old?.theme === cast.header.theme) return;
    this.term?.dispose();
    const theme = cast.header.theme;
    const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
    const hex = /^#[0-9a-f]{6}$/i;
    const palette = String(theme?.palette ?? '').split(':');
    const colors: Record<string, string> = { background: '#14181d', foreground: '#dfe5ea', cursor: '#dfe5ea' };
    if (theme && hex.test(theme.fg) && hex.test(theme.bg)) {
      Object.assign(colors, { background: theme.bg, foreground: theme.fg, cursor: theme.fg });
      names.forEach((n, i) => {
        const c = palette[i] ?? palette[i - 8];
        if (hex.test(c ?? '')) colors[n] = c;
      });
    }
    this.box.style.background = colors.background;
    this.term = new Terminal({
      cols: cast.header.cols, rows: cast.header.rows, disableStdin: true, scrollback: 0, theme: colors, cursorInactiveStyle: 'block',
      fontFamily: 'ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace', linkHandler: { activate: () => {} },
    });
    this.term.open(this.host);
    this.fit();
  }

  private fit() {
    if (!this.term) return;
    const width = this.box.clientWidth - parseFloat(getComputedStyle(this.box).paddingLeft) * 2;
    // Monospace characters are about 0.6 of the font size wide.
    const size = Math.max(3, Math.min(17, Math.floor((width / this.term.cols / 0.605) * 10) / 10));
    if (size !== this.term.options.fontSize) this.term.options.fontSize = size;
  }

  /** The text the reader has selected on the screen with the mouse. */
  selection(): string {
    return this.term?.getSelection() ?? '';
  }

  clearSelection() {
    this.term?.clearSelection();
  }

  /** Ask for a position. If several requests come in while drawing, only the last one counts. */
  show(time: number) {
    this.wanted = time;
    if (!this.busy) void this.draw();
  }

  private async draw() {
    this.busy = true;
    let shown = NaN;
    while (this.cast && this.term && (this.stale || shown !== this.wanted)) {
      const { cast, term } = this;
      const target = (shown = this.wanted);
      const last = cast.events[this.next - 1];
      if (this.stale || (last && last.time > target)) {
        this.stale = false;
        this.next = 0;
        term.reset();
        this.resize(cast.header.cols, cast.header.rows);
      }
      let text = '';
      const flush = () => new Promise<void>((done) => (text ? term.write(text, done) : done()));
      while (this.next < cast.events.length && cast.events[this.next].time <= target) {
        const e = cast.events[this.next++];
        if (e.code === 'o') text += e.data;
        const size = e.code === 'r' ? parseSize(e.data) : undefined;
        if (size) {
          await flush();
          text = '';
          this.resize(size.cols, size.rows);
        }
      }
      await flush();
    }
    this.busy = false;
  }

  private resize(cols: number, rows: number) {
    if (this.term!.cols === cols && this.term!.rows === rows) return;
    this.term!.resize(cols, rows);
    this.fit();
  }
}
