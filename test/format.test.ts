import { describe, expect, it } from 'vitest';
import { conversionNotes, parseCast, serializeCast } from '../src/core/index.js';

const theme = { fg: '#d0d0d0', bg: '#212121', palette: '#151515:#ac4142:#7e8e50:#e5b567:#6c99bb:#9f4e85:#7dd6cf:#d0d0d0' };
const v2 = [
  JSON.stringify({ version: 2, width: 90, height: 30, timestamp: 1504467315, title: 'Demo', command: 'sh', idle_time_limit: 2, env: { TERM: 'xterm-256color', SHELL: '/bin/zsh' }, theme, my_field: { a: 1 } }),
  '[0.248848, "o", "\\u001b[1;31mHello \\u001b[32mWorld!\\u001b[0m\\n"]',
  '[1.001376, "i", "x"]',
  '[2.5, "m", "Chapter"]',
  '[3.0, "r", "100x50"]',
  '[3.5, "z", {"new": true}]',
  '[4.143733, "o", "bye"]',
].join('\n');
const v3 = [
  JSON.stringify({ version: 3, term: { cols: 80, rows: 24, type: 'xterm', version: 'VTE(7802)', theme }, tags: ['a'], title: 'T' }),
  '# a comment',
  '[0.248, "o", "Hello"]',
  '[1.001, "o", "there"]',
  '[3.500, "m", ""]',
  '[0.887, "x", "0"]',
].join('\n');

describe('reading', () => {
  it('reads version 2 with absolute times', () => {
    const c = parseCast(v2);
    expect(c.header).toMatchObject({ cols: 90, rows: 30, title: 'Demo', command: 'sh', idleTimeLimit: 2, termType: 'xterm-256color', theme });
    expect(c.header.extra).toEqual({ my_field: { a: 1 } });
    expect(c.events.map((e) => e.time)).toEqual([0.248848, 1.001376, 2.5, 3, 3.5, 4.143733]);
    expect(c.events.map((e) => e.code).join('')).toBe('oimrzo');
  });
  it('reads version 3 intervals as running time and skips comments', () => {
    const c = parseCast(v3);
    expect(c.header).toMatchObject({ cols: 80, rows: 24, termType: 'xterm', termVersion: 'VTE(7802)', tags: ['a'] });
    expect(c.events.map((e) => +e.time.toFixed(3))).toEqual([0.248, 1.249, 4.749, 5.636]);
    expect(c.warnings[0]).toMatch(/comment/);
  });
  it('accepts a byte order mark, CRLF and a half-written last line', () => {
    const c = parseCast('\uFEFF' + v2.replace(/\n/g, '\r\n') + '\r\n[5.0, "o", "cut o');
    expect(c.events).toHaveLength(6);
    expect(c.warnings[0]).toMatch(/incomplete/);
  });
  it('gives the line number for a bad event', () => {
    expect(() => parseCast('{"version":2,"width":80,"height":24}\n[1,"o","a"]\nnope\n[2,"o","b"]')).toThrow(/Line 3/);
    expect(() => parseCast('{"version":2,"width":80,"height":24}\n[1,"o"]\n[2,"o","b"]')).toThrow(/Line 2/);
  });
  it('refuses other versions and other files', () => {
    expect(() => parseCast('{"version":1,"width":80,"height":24,"stdout":[]}')).toThrow(/version 1/);
    expect(() => parseCast('hello')).toThrow(/asciicast/);
    expect(() => parseCast('{"version":3,"term":{"rows":3}}')).toThrow(/cols/);
  });
});

describe('writing', () => {
  it('writes version 2 back with the same content', () => {
    const again = parseCast(serializeCast(parseCast(v2)));
    expect(again).toEqual(parseCast(v2));
    expect(serializeCast(parseCast(v2)).split('\n')[1]).toBe('[0.248848, "o", "\\u001b[1;31mHello \\u001b[32mWorld!\\u001b[0m\\n"]');
  });
  it('writes version 3 back with the same intervals', () => {
    const lines = serializeCast(parseCast(v3)).trim().split('\n');
    expect(lines.slice(1)).toEqual(['[0.248, "o", "Hello"]', '[1.001, "o", "there"]', '[3.500, "m", ""]', '[0.887, "x", "0"]']);
    expect(JSON.parse(lines[0])).toEqual(JSON.parse(v3.split('\n')[0]));
  });
  it('converts 2 to 3 and back, keeping header, events and times', () => {
    const a = parseCast(v2);
    const text3 = serializeCast(a, 3);
    expect(JSON.parse(text3.split('\n')[0])).toEqual({
      version: 3, term: { cols: 90, rows: 30, type: 'xterm-256color', theme }, timestamp: 1504467315, idle_time_limit: 2,
      command: 'sh', title: 'Demo', env: { TERM: 'xterm-256color', SHELL: '/bin/zsh' }, my_field: { a: 1 },
    });
    const b = parseCast(serializeCast(parseCast(text3), 2));
    expect(b.header).toEqual(a.header);
    expect(b.events.map((e) => [e.code, e.data])).toEqual(a.events.map((e) => [e.code, e.data]));
    b.events.forEach((e, i) => expect(Math.abs(e.time - a.events[i].time)).toBeLessThan(0.001));
  });
  it('converts 3 to 2 and says what is lost', () => {
    const c = parseCast(v3);
    const h = JSON.parse(serializeCast(c, 2).split('\n')[0]);
    expect(h).toMatchObject({ version: 2, width: 80, height: 24, env: { TERM: 'xterm' }, theme, tags: ['a'] });
    expect(conversionNotes(c, 2)[0]).toMatch(/terminal version/);
  });
  it('does not drift when many small intervals are rounded', () => {
    const c = parseCast(v2);
    c.events = Array.from({ length: 10000 }, (_, i) => ({ time: (i + 1) * 0.0104, code: 'o', data: 'x' }));
    expect(parseCast(serializeCast(c, 3)).events.at(-1)!.time).toBeCloseTo(104, 2);
  });
});
