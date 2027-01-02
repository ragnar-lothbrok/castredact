// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { make } from './helpers.js';

const made: any[] = [];
// The real terminal needs a browser to draw. The one without a display behaves the same otherwise.
vi.mock('@xterm/xterm', async () => {
  const headless: any = await import('@xterm/headless');
  const Base = (headless.Terminal ?? headless.default.Terminal) as new (o: object) => any;
  class Terminal extends Base {
    disposed = false;
    constructor(options: any) {
      const { linkHandler, ...rest } = options;
      super({ ...rest, allowProposedApi: true });
      made.push(this);
    }
    open() {}
    dispose() { this.disposed = true; super.dispose(); }
    getSelection() { return 'picked'; }
    clearSelection() {}
  }
  return { Terminal };
});
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

const { Preview } = await import('../web/preview.js');
beforeAll(() => { globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never; });

const text = () => { const t = made.at(-1); const b = t.buffer.active; return Array.from({ length: t.rows }, (_, y) => b.getLine(b.baseY + y)?.translateToString(true) ?? '').join('\n').trim(); };
/** Waits for the screen and not for a fixed time, so a busy computer does not fail the test. */
const shows = (wanted: string) => vi.waitFor(() => expect(text()).toBe(wanted), { timeout: 20_000, interval: 5 });
const open = (cast: ReturnType<typeof make>) => { const p = new Preview(document.createElement('div'), document.createElement('div')); p.load(cast); return p; };

describe('preview', () => {
  const cast = make([[1, 'o', 'one'], [2, 'o', ' two'], [3, 'r', '20x5'], [4, 'o', ' three']]);
  it('shows the screen at a time, forwards and backwards', async () => {
    const p = open(cast);
    p.show(1);
    await shows('one');
    p.show(4);
    await shows('one two three');
    expect([made.at(-1).cols, made.at(-1).rows]).toEqual([20, 5]);
    p.show(2);
    await shows('one two');
    expect([made.at(-1).cols, made.at(-1).rows]).toEqual([40, 8]);
  });
  it('ends at the last position when several are asked for at once', async () => {
    const p = open(cast);
    for (const t of [4, 1, 3, 0, 2]) p.show(t);
   
    await shows('one two');
  });
  it('draws again after an edit, and takes the colours of the recording', async () => {
    const p = open(cast);
    p.show(2);
    await shows('one two');
    const before = made.length;
    p.load(make([[1, 'o', 'new']])); p.show(2);
    await shows('new');
    expect(made.length).toBe(before);
    p.load(make([[1, 'o', 'x']], { theme: { fg: '#111111', bg: '#eeeeee', palette: '#000000:#aa0000' } }));
    expect(made.length).toBe(before + 1);
    expect(made.at(-2).disposed).toBe(true);
    expect(made.at(-1).options.theme).toMatchObject({ background: '#eeeeee', foreground: '#111111', red: '#aa0000' });
    expect(p.selection()).toBe('picked');
  });
});
