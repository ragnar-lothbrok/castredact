import type { Cast } from '../src/core/index.js';

export const make = (events: [number, string, unknown][], header: Partial<Cast['header']> = {}): Cast => ({
  version: 2,
  header: { cols: 40, rows: 8, extra: {}, ...header },
  events: events.map(([time, code, data]) => ({ time, code, data })),
  warnings: [],
});

/** One output event per character. */
export const typed = (text: string, start = 1, step = 0.1): [number, string, unknown][] =>
  [...text].map((ch, i) => [start + i * step, 'o', ch]);

export const out = (cast: Cast) => cast.events.filter((e) => e.code === 'o').map((e) => e.data as string).join('');

// Built from pieces so that no complete token appears in this repository.
export const FAKE = {
  github: ['gh', 'p_', 'FAKEfake0000', 'NotARealToken', '11112222333'].join(''),
  aws: ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join(''),
  jwt: ['ey', 'JhbGciOiJub25lIn0', '.ey', 'JzdWIiOiJmYWtlIn0', '.bm90LXJlYWwtc2ln'].join(''),
  email: 'demo.user@example.com',
};
