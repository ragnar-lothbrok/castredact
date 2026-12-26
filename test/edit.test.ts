import { describe, expect, it } from 'vitest';
import { addMarker, cut, duration, History, limitIdle, listMarkers, moveMarker, removeInput, removeMarker, renameMarker, screenAt, setSpeed, trim, type Cast } from '../src/core/index.js';
import { make, out } from './helpers.js';

const times = (c: Cast) => c.events.map((e) => +e.time.toFixed(4));
const print = async (c: Cast) => (await screenAt(c)).fingerprint();

describe('timing', () => {
  const c = make([[1, 'o', 'a'], [11, 'o', 'b'], [11.5, 'o', 'c'], [20, 'o', 'd']]);
  it('limits idle gaps, including the one at the start', () => {
    expect(times(limitIdle(c, 2))).toEqual([1, 3, 3.5, 5.5]);
    expect(times(limitIdle(c, 0.5))).toEqual([0.5, 1, 1.5, 2]);
  });
  it('does not let a marker stretch a pause', () => {
    const m = limitIdle(addMarker(c, 6, 'half way'), 2);
    expect(times(m)).toEqual([1, 2, 3, 3.5, 5.5]);
    expect(times(limitIdle(make([[1, 'o', 'a'], [9, 'm', '']]), 2))).toEqual([1, 3]);
  });
  it('changes the speed of a section only', () => {
    expect(times(setSpeed(c, 1, 11, 2))).toEqual([1, 6, 6.5, 15]);
    expect(times(setSpeed(c, 11, 20, 0.5))).toEqual([1, 11, 12, 29]);
  });
  it('rejects bad values', () => {
    expect(() => setSpeed(c, 3, 3, 2)).toThrow();
    expect(() => setSpeed(c, 1, 3, 0)).toThrow();
    expect(() => limitIdle(c, NaN)).toThrow();
  });
});

describe('markers', () => {
  it('adds, renames, moves and removes them in time order', () => {
    let c = addMarker(make([[1, 'o', 'a'], [2, 'o', 'b'], [3, 'o', 'c']]), 1.5, 'one');
    c = addMarker(c, 2.5, 'two');
    expect(listMarkers(c)).toEqual([{ index: 1, time: 1.5, label: 'one' }, { index: 3, time: 2.5, label: 'two' }]);
    c = moveMarker(renameMarker(c, 1, 'last'), 1, 2.75);
    expect(listMarkers(c).map((m) => m.label)).toEqual(['two', 'last']);
    c = moveMarker(c, 3, 99);
    expect(duration(c)).toBe(3);
    expect(listMarkers(removeMarker(c, 2)).map((m) => m.label)).toEqual(['last']);
    expect(() => removeMarker(c, 0)).toThrow();
  });
});

describe('undo and redo', () => {
  it('walks back and forth and forgets redo after a new edit', () => {
    const h = new History(1);
    h.push(2, 'two');
    h.push(3, 'three');
    expect([h.undo(), h.value, h.undoLabel, h.redoLabel]).toEqual([true, 2, 'two', 'three']);
    expect([h.redo(), h.value, h.redo()]).toEqual([true, 3, false]);
    h.undo();
    h.push(9, 'nine');
    expect(h.redoLabel).toBeUndefined();
  });
});

describe('cutting', () => {
  const E = '\x1b';
  const cases: Record<string, [number, string, unknown][]> = {
    'plain lines and colour left on': [
      [1, 'o', `one\r\n${E}[31mtwo\r\n`], [2, 'o', `${E}[1;44mthree`], [3, 'o', '\r\nfour'], [4, 'o', ' five\r\n$ '],
    ],
    'cursor moves and erasing': [
      [1, 'o', 'aaaa\r\nbbbb\r\ncccc'], [2, 'o', `${E}[2A${E}[2Kxx`], [3, 'o', `${E}[1;30Hright`], [4, 'o', `${E}[Bdown\rstart`],
    ],
    'scrolling output': [
      [1, 'o', 'start\r\n'], [2, 'o', Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\r\n')], [3, 'o', '\r\nmore'], [4, 'o', '\r\nend'],
    ],
    'full screen program opened in the cut': [
      [1, 'o', '$ vim\r\n'], [2, 'o', `${E}[?1049h${E}[H${E}[2Jfile text`], [3, 'o', `${E}[5;5Hedit`], [4, 'o', `${E}[?1049l$ done`],
    ],
    'full screen program closed in the cut': [
      [1, 'o', `$ vim${E}[?1049h${E}[Hfile`], [2, 'o', `${E}[?1049l`], [3, 'o', '\r\n$ next'], [4, 'o', '\r\nlast'],
    ],
    'scroll region': [
      [1, 'o', 'head\r\n'], [2, 'o', `${E}[2;5r${E}[5;1Hbottom`], [3, 'o', '\nscrolled'], [4, 'o', '\nagain'],
    ],
    'saved cursor': [
      [1, 'o', 'hello'], [2, 'o', `${E}7${E}[6;6Haway`], [3, 'o', `${E}8 world`], [4, 'o', '!'],
    ],
    'resize in the cut': [
      [1, 'o', 'before\r\n'], [2, 'r', '30x6'], [2.5, 'o', 'x'.repeat(35)], [3, 'o', '\r\nafter'], [4, 'o', ' end'],
    ],
    'hidden cursor and wide characters': [
      [1, 'o', '日本'], [2, 'o', `${E}[?25l語 é 🎉`], [3, 'o', ' ok'], [4, 'o', '\r\nend'],
    ],
    'line drawing characters': [
      [1, 'o', 'a'], [2, 'o', `${E}(0`], [3, 'o', 'lqqk'], [4, 'o', `${E}(B end`],
    ],
    'escape sequence split at both edges': [
      [1, 'o', `red ${E}[3`], [2, 'o', `1mtext ${E}[4`], [3, 'o', '4mblue background'], [4, 'o', ' end'],
    ],
    'cursor waiting at the right edge': [
      [1, 'o', 'x'], [2, 'o', 'y'.repeat(39)], [3, 'o', 'z'], [4, 'o', 'zz'],
    ],
  };
  for (const [name, events] of Object.entries(cases)) {
    for (const mode of ['auto', 'replay'] as const) {
      it(`keeps the screen the same: ${name} (${mode})`, async () => {
        const c = make(events);
        const r = await cut(c, 1.5, 3, mode);
        expect(duration(r.cast)).toBeCloseTo(2.5);
        expect(await print(r.cast)).toBe(await print(c));
        // And at the moment right after the cut.
        expect((await screenAt(r.cast, 1.5)).fingerprint()).toBe((await screenAt(c, 3)).fingerprint());
        if (mode === 'auto') expect(r.exact).toBe(true);
      });
    }
  }
  it('uses a snapshot for ordinary output and drops text that scrolled away', async () => {
    const r = await cut(make(cases['scrolling output']), 1.5, 3);
    expect(r.method).toBe('snapshot');
    expect(out(r.cast)).not.toContain('line 3\r');
    const replay = await cut(make(cases['scrolling output']), 1.5, 3, 'replay');
    expect(out(replay.cast)).toContain('line 3\r');
  });
  it('falls back to replay when a snapshot is not exact', async () => {
    expect((await cut(make(cases['line drawing characters']), 1.5, 3)).method).toBe('replay');
    expect((await cut(make(cases['line drawing characters']), 1.5, 3, 'snapshot')).exact).toBe(false);
  });
  it('cuts from the very start', async () => {
    const c = make(cases['plain lines and colour left on']);
    const r = await cut(c, 0, 3);
    expect(times(r.cast)).toEqual([0, 0, 1]);
    expect(await print(r.cast)).toBe(await print(c));
  });
  it('removes the end without a jump and keeps the exit status', async () => {
    const c = make([...cases['plain lines and colour left on'], [5, 'x', '0']]);
    const r = await cut(c, 2.5, 99);
    expect(r.method).toBe('trim');
    expect(r.cast.events.map((e) => [e.time, e.code])).toEqual([[1, 'o'], [2, 'o'], [2.5, 'x']]);
  });
  it('changes nothing when the range is after the end', async () => {
    const c = make([[1, 'o', 'a'], [5, 'x', '0']]);
    expect((await cut(c, 100, 120)).cast).toEqual(c);
  });
  it('keeps only a middle part', async () => {
    const c = make(cases['cursor moves and erasing']);
    const r = await trim(c, 2, 3.5);
    expect(await print(r.cast)).toBe((await screenAt(c, 3.5)).fingerprint());
    expect(times(r.cast)).toEqual([0, 0, 1]);
  });
  it('needs nothing at the cut when no output was removed', async () => {
    const r = await cut(make([[1, 'o', 'a'], [5, 'o', 'b']]), 2, 4);
    expect(r.method).toBe('none');
    expect(times(r.cast)).toEqual([1, 3]);
  });
  it('gives the same screens for random output', async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const bits = ['abc', 'hello world ', '\r\n', '\n', '\b', '\t', '日', '\x1b[K', '\x1b[2J', '\x1b[31m', '\x1b[0m', '\x1b[7m', '\x1b[H', '\x1b[3;9H', '\x1b[2L', '\x1b[M', '\x1b[2P', '\x1b[3@', '\x1b[A', '\x1bM', '\x1b[2;6r', '\x1b[r', '\x1b7', '\x1b8', '\x1b[?1049h', '\x1b[?1049l', '\x1b[?7l', '\x1b[?7h', 'long '.repeat(12)];
    let snapshots = 0;
    for (let n = 0; n < 100; n++) {
      const events = Array.from({ length: 30 }, (_, i): [number, string, unknown] => [i + 1, 'o', Array.from({ length: 1 + rnd(4) }, () => bits[rnd(bits.length)]).join('')]);
      const c = make(events);
      const from = 1 + rnd(12);
      const r = await cut(c, from, from + 1 + rnd(12));
      if (r.method === 'snapshot') snapshots++;
      expect(await print(r.cast)).toBe(await print(c));
    }
    expect(snapshots).toBeGreaterThan(50);
  }, 60_000);
});

it('removes typed input', () => {
  expect(removeInput(make([[1, 'i', 'a'], [2, 'o', 'a']])).events.map((e) => e.code)).toEqual(['o']);
});
