import { describe, expect, it } from 'vitest';
import { parseCast, redact, scan, screenAt, serializeCast, toHtml, verify, type Cast } from '../src/core/index.js';
import { FAKE, make, out, typed } from './helpers.js';

const E = '\x1b';
const wide = { cols: 100, rows: 10 };
const text = async (c: Cast) => (await screenAt(c)).text().join('\n').trimEnd();
const strip = (s: string) => s.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[A-Za-z]/g, '');

/** Redact, export, read back and scan again, the way the editor and the CLI do. */
function clean(c: Cast, options = {}) {
  const r = redact(c, options);
  expect(r.remaining).toEqual([]);
  for (const v of [2, 3] as const) {
    const again = parseCast(serializeCast(r.cast, v));
    expect(verify(again, r.removed, options, r.kept)).toEqual([]);
  }
  return r;
}

describe('patterns', () => {
  const body = 'Zm9vYmFyRkFLRWZha2Vub3RhcmVhbGtleQ';
  const samples: Record<string, [string, string]> = {
    github: [FAKE.github, 'x'],
    'aws-key-id': [FAKE.aws, 'x'],
    jwt: [FAKE.jwt, 'x'],
    email: [FAKE.email, 'x'],
    gitlab: ['glp' + 'at-' + body.slice(0, 20), 'x'],
    slack: ['xo' + 'xb-' + '000000000000-FAKEFAKEFAKE', 'x'],
    stripe: ['sk' + '_te' + 'st_' + body.slice(0, 24), 'x'],
    'sk-key': ['s' + 'k-' + body, 'x'],
    google: ['AI' + 'za' + (body + 'abc').slice(0, 35), 'x'],
    'package-registry': ['np' + 'm_' + (body + 'abc').slice(0, 36), 'x'],
  };
  for (const [kind, [value]] of Object.entries(samples)) {
    it(`finds ${kind}`, () => {
      const f = scan(make([[1, 'o', `value ${value} end`]], wide));
      expect(f.map((x) => [x.kind, x.value])).toEqual([[kind, value]]);
      expect(out(clean(make([[1, 'o', `value ${value} end`]], wide)).cast)).toBe(`value ${'*'.repeat(value.length)} end`);
    });
  }
  it('finds passwords in settings, flags, headers and URLs', () => {
    const lines = ['DB_PASSWORD=not-a-real-one', '"api_key": "fakefake99"', 'mycli --token fake-flag-value', 'Authorization: Bearer fake-bearer-value', 'postgres://app:fake-pw-1@db.example.com/x'];
    const f = scan(make(lines.map((l, i) => [i, 'o', l + '\r\n']), wide));
    expect(f.map((x) => x.value)).toEqual(['not-a-real-one', 'fakefake99', 'fake-flag-value', 'fake-bearer-value', 'fake-pw-1']);
  });
  it('leaves ordinary text alone', () => {
    const c = make([[1, 'o', 'export TOKEN=$MY_TOKEN\r\npassword: ********\r\ngit clone git@github.com:a/b.git\r\nnpm i lodash@4.17.21\r\ntokens: 12\r\nmax_tokens=4096\r\nconst token = getToken()\r\napi_key=os.environ["X"]\r\ntokenizer: whitespace\r\nlogin --password-stdin registry\r\nPassword: \r\nhello there\r\ncommit 3f786850e387550fdab836ed7e6dc881de23001b\r\n']], wide);
    expect(scan(c)).toEqual([]);
  });
});

describe('secrets that are not in one piece', () => {
  it('typed one character per event', async () => {
    const c = make([[0.5, 'o', '$ '], ...typed(`export GH=${FAKE.github}`)], wide);
    const r = clean(c);
    expect(r.removed.map((f) => f.value)).toEqual([FAKE.github]);
    expect(await text(r.cast)).toBe(`$ export GH=${'*'.repeat(FAKE.github.length)}`);
    expect(r.cast.events).toHaveLength(c.events.length);
  });
  it('broken up by colour codes and across events', async () => {
    const t = FAKE.github;
    const c = make([[1, 'o', `${t.slice(0, 6)}${E}[1;32m${t.slice(6, 15)}${E}[`], [2, 'o', `0m${t.slice(15, 30)}`], [3, 'o', `${E}[4m${t.slice(30)}${E}[0m!`]], wide);
    const r = clean(c);
    expect(strip(out(r.cast))).toBe('*'.repeat(t.length) + '!');
    expect(out(r.cast)).toContain(`${E}[1;32m`);
  });
  it('wrapped over the edge of the screen', async () => {
    const c = make([[1, 'o', `a long line of text ${FAKE.github} tail`]], { cols: 32, rows: 6 });
    const r = clean(c);
    expect((await text(r.cast)).replace(/\n/g, '')).toBe(`a long line of text ${'*'.repeat(FAKE.github.length)} tail`);
  });
  it('wrapped the way a shell line editor does it, with a space and a return', () => {
    const t = FAKE.github;
    const c = make([...typed(`$ x=${t.slice(0, 16)}`), [5, 'o', `${t[16]} \r`], ...typed(t.slice(16), 6)], { cols: 20, rows: 6 });
    // The first character of the next row is printed twice by the shell.
    c.events = make([[1, 'o', `$ x=${t.slice(0, 16)}`], [2, 'o', ' \r'], ...typed(t.slice(16), 6)], { cols: 20, rows: 6 }).events;
    const r = clean(c);
    expect(strip(out(r.cast)).replace(/[ \r]/g, '')).toBe(`$x=${'*'.repeat(t.length)}`);
  });
  it('redrawn after every key, as shells with highlighting do', () => {
    for (const secret of [FAKE.github, 'PASSWORD=hunter2hunter']) {
      const events: [number, string, unknown][] = [[0, 'o', '$ ']];
      for (let i = 1; i <= secret.length; i++) {
        events.push([i, 'o', '\b'.repeat(i - 1) + `${E}[32m${secret.slice(0, i)}${E}[39m`]);
      }
      const r = clean(make([...events, [99, 'o', '\r\n']], wide));
      const value = secret.split('=').pop()!;
      for (let n = 4; n <= value.length; n++) expect(strip(out(r.cast))).not.toContain(value.slice(0, n));
    }
  });
  it('shown early by shell suggestions and typed over', () => {
    for (const [name, value] of [['GH', FAKE.github], ['DB_PASSWORD', 'correcthorse']]) {
      const line = `export ${name}=${value}`;
      const c = make([...line].map((ch, i) => {
        const rest = line.slice(i + 1);
        return [i, 'o', `${ch}${E}[90m${rest}${E}[39m${rest ? `${E}[${rest.length}D` : ''}`];
      }), { cols: 120, rows: 5 });
      const left = strip(out(clean(c).cast));
      for (let i = 0; i + 4 <= value.length; i++) expect(left).not.toContain(value.slice(i, i + 4));
    }
  });
  it('typed in two halves, with the middle inserted later', async () => {
    const t = FAKE.github;
    const c = make([[1, 'o', t.slice(0, 10) + t.slice(20)], [2, 'o', `${E}[${t.length - 20}D${E}[10@${t.slice(10, 20)}`]], wide);
    expect(await text(clean(c).cast)).toBe('*'.repeat(t.length));
  });
  it('split at random places with random codes and widths', () => {
    let seed = 5;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const codes = ['[1m', '[0m', '[38;5;12m', ']0;t\x07', '[?25h'];
    for (let round = 0; round < 300; round++) {
      const value = [FAKE.github, FAKE.aws, FAKE.jwt, FAKE.email][rnd(4)];
      const cols = 12 + rnd(80);
      let raw = 'x'.repeat(rnd(cols)) + ' ';
      for (const ch of value) raw += (rnd(4) ? '' : E + codes[rnd(5)]) + ch;
      raw += ' end\r\n';
      const events: [number, string, unknown][] = [];
      for (let i = 0; i < raw.length; ) events.push([events.length, 'o', raw.slice(i, (i += 1 + rnd(9)))]);
      const r = redact(make(events, { cols, rows: 6 }));
      expect(r.remaining).toEqual([]);
      expect(r.removed).toHaveLength(1);
      expect(strip(out(r.cast)).match(/\*/g)).toHaveLength(value.length);
    }
  });
  it('drawn out of order with cursor moves', async () => {
    const t = FAKE.aws;
    const c = make([[1, 'o', `${E}[3;11H${t.slice(10)}`], [2, 'o', `${E}[3;1H${t.slice(0, 10)}`]], wide);
    expect(await text(clean(c).cast)).toBe(`\n\n${'*'.repeat(20)}`);
  });
  it('overwritten in the same event, so it never stays on screen', () => {
    const r = clean(make([[1, 'o', `token ${FAKE.github}\r${E}[2Kdone\r\n`]], wide));
    expect(out(r.cast)).not.toContain('FAKEfake');
  });
  it('printed with the repeat code', () => {
    const c = make([[1, 'o', `PASSWORD=abc${E}[6b99\r\n`]], wide);
    const r = clean(c);
    expect(strip(out(r.cast))).not.toMatch(/abc/);
  });
  it('a private key over many lines, with and without its last line', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `FAKEKEYLINE${String(i).padStart(2, '0')}notarealkey+/abcdefghijklmnop`);
    const head = '-----BEGIN ' + 'PRIVATE KEY-----';
    const foot = '-----END ' + 'PRIVATE KEY-----';
    for (const all of [[head, ...lines, foot, '$ '], [head, ...lines]]) {
      const events = all.join('\r\n').match(/[\s\S]{1,17}/g)!.map((s, i): [number, string, unknown] => [i, 'o', s]);
      const r = clean(make(events, { cols: 80, rows: 5 }));
      expect(r.removed.map((f) => f.kind)).toEqual(['private-key']);
      expect(out(r.cast)).not.toContain('KEYLINE');
      expect(out(r.cast).split('\r\n').map((l) => l.length)).toEqual(all.map((l) => l.length));
    }
  });
});

describe('other places', () => {
  it('typed input, with and without a corrected mistake', () => {
    const keys = [...FAKE.github.slice(0, 10), 'Q', '\x7f', ...FAKE.github.slice(10), '\r'];
    const c = make(keys.map((k, i) => [i, 'i', k]));
    const r = clean(c);
    expect(r.removed[0]).toMatchObject({ kind: 'github', value: FAKE.github, places: ['input'] });
    expect(r.cast.events.filter((e) => e.data === '*')).toHaveLength(FAKE.github.length);
  });
  it('a password typed at a prompt that shows nothing', () => {
    const c = make([[1, 'o', '[sudo] password for demo: '], ...[...'pa55 word\r'].map((k, i): [number, string, unknown] => [2 + i, 'i', k]), [20, 'o', '\r\n$ '], [21, 'i', 'l'], [22, 'i', 's']]);
    const r = clean(c);
    expect(r.removed).toMatchObject([{ kind: 'hidden-prompt', value: 'pa55 word' }]);
    expect(r.cast.events.filter((e) => e.code === 'i').map((e) => e.data).join('')).toBe('*********\rls');
  });
  it('title, command, environment, markers and unknown fields', () => {
    const c = make([[1, 'm', `use ${FAKE.github}`], [2, 'z', { note: [FAKE.email] }]], {
      title: `Login as ${FAKE.email}`, command: `curl -H "Authorization: Bearer ${FAKE.jwt}"`, env: { SHELL: '/bin/sh', API_TOKEN: 'short' }, extra: { host: { owner: FAKE.email } },
    });
    const s = serializeCast(clean(c).cast);
    for (const v of [FAKE.github, FAKE.email, FAKE.jwt, 'short']) expect(s).not.toContain(v);
    expect(s).toContain('/bin/sh');
    expect(s).toContain('"Login as ****');
  });
  it('window titles, links and clipboard text', () => {
    const clip = btoa(FAKE.github);
    const c = make([[1, 'o', `${E}]0;ssh ${FAKE.email}\x07${E}]8;;https://u:fake-link-pw@example.com${E}\\link${E}]8;;${E}\\`], [2, 'o', `${E}]52;c;${clip}\x07`]]);
    const r = clean(c);
    expect(r.removed.map((f) => f.kind).sort()).toEqual(['clipboard', 'email', 'url-password']);
    expect(r.removed.find((f) => f.kind === 'email')!.places).toContain('title or link');
    expect(out(r.cast)).not.toContain(clip.slice(0, 12));
  });
  it('your own words, in any case and with wide characters', async () => {
    const c = make([[1, 'o', 'Acme Corp and ACME '], [2, 'o', 'corp, 日本語 ok']], wide);
    const r = clean(c, { words: ['acme corp', '日本語'] });
    expect(await text(r.cast)).toBe('**** **** and **** ****, ****** ok');
  });
});

describe('choices and checks', () => {
  it('keeps the layout exactly the same width', async () => {
    const c = make([[1, 'o', `| ${FAKE.email} | ok |\r\n| ${'x'.repeat(FAKE.email.length)} | ok |`]], wide);
    const [a, b] = (await text(clean(c).cast)).split('\n');
    expect(a.length).toBe(b.length);
  });
  it('removes only what was chosen', () => {
    const c = make([[1, 'o', `${FAKE.email} ${FAKE.aws}`]], wide);
    const r = clean(c, { select: (f: { kind: string }) => f.kind !== 'email' });
    expect(out(r.cast)).toBe(`${FAKE.email} ${'*'.repeat(20)}`);
    expect(r.kept.map((f) => f.kind)).toEqual(['email']);
    expect(scan(c, { skip: ['email'] }).map((f) => f.kind)).toEqual(['aws-key-id']);
  });
  it('reports a secret that is still in the file', () => {
    const c = make([[1, 'o', FAKE.aws]], wide);
    const { removed } = redact(c);
    expect(verify(c, removed).map((f) => f.value)).toEqual([FAKE.aws]);
    const custom = make([[1, 'o', 'code name falcon9x']], wide);
    const r = redact(custom, { words: ['falcon9x'] });
    expect(verify(custom, r.removed)).toHaveLength(1);
  });
  it('does not change the cast it was given', () => {
    const c = make([[1, 'o', FAKE.aws]], { ...wide, title: FAKE.email });
    const copy = structuredClone(c);
    redact(c);
    expect(c).toEqual(copy);
  });
  it('is quick enough on a long recording', () => {
    const recording = (length: number) => {
      const events = Array.from({ length }, (_, i): [number, string, unknown] => [i / 10, 'o', `${E}[32m[${i}]${E}[0m compiled module ${i % 977} in ${i % 31} ms\r\n`]);
      events[Math.floor(length * 0.45)][2] = `key ${FAKE.aws}\r\n`;
      return make(events, { cols: 120, rows: 40 });
    };
    // Processor time for the quickest of a few runs, so other work on the computer counts for little.
    const cost = (cast: Cast, runs: number) => {
      let best = Infinity;
      for (let i = 0; i < runs; i++) {
        const start = process.cpuUsage();
        redact(cast);
        const used = process.cpuUsage(start);
        best = Math.min(best, used.user + used.system);
      }
      return best;
    };
    const short = recording(5000);
    const long = recording(20000);
    expect(clean(long).removed).toHaveLength(1);
    cost(short, 2); // Let the engine warm up before measuring.
    // How fast a computer is says nothing about the code, so compare the code with itself:
    // four times the events should cost about four times as much. A slip that makes the
    // cost grow with the square of the length would give 16 here.
    expect(cost(long, 3) / cost(short, 5)).toBeLessThan(10);
  }, 120_000);
});

it('writes one HTML file without breaking out of the script tag', () => {
  const html = toHtml(make([[1, 'o', '</script><b>']], { title: '<x>' }), { js: 'var a="</script>"', css: 'a{}', license: 'Apache-2.0 --> x' });
  expect(html.match(/<\/script>/g)).toHaveLength(2);
  expect(html).toContain('<title>&#60;x&#62;</title>');
  expect(html).not.toMatch(/(src|href)="http/);
});
