import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { duration, parseCast } from '../src/core/index.js';
import { FAKE } from './helpers.js';

const sample = 'examples/deploy-demo.cast';
const dir = mkdtempSync(join(tmpdir(), 'castredact-'));
const at = (name: string) => join(dir, name);
const cli = resolve('dist/cli.js');
const run = (args: string[], input?: string, cwd?: string) => {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input, cwd });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const read = (name: string) => parseCast(readFileSync(at(name), 'utf8'));

beforeAll(() => {
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('scrub', () => {
  it('writes a clean file that passes --check', () => {
    expect(run(['scrub', sample, '--check']).code).toBe(1);
    const r = run(['scrub', sample, '-o', at('clean.cast'), '--word', 'staging', '--mask', '•']);
    expect(r.code).toBe(0);
    expect(r.err).not.toMatch(/not-a-real-password|demo@example/);
    const text = readFileSync(at('clean.cast'), 'utf8');
    expect(text).not.toMatch(/staging|mail-pass|demo@example/);
    expect(text).toContain('•');
    expect(run(['scrub', at('clean.cast'), '--check']).code).toBe(0);
  });
  it('can skip a kind, drop typed input and read standard input', () => {
    const cast = '{"version":2,"width":40,"height":5}\n[1,"i","x"]\n[2,"o","demo@example.com"]\n';
    const r = run(['scrub', '-', '--skip', 'email', '--drop-input'], cast);
    expect(r.code).toBe(0);
    expect(parseCast(r.out).events.map((e) => e.data)).toEqual(['demo@example.com']);
  });
});

describe('trim', () => {
  it('cuts, changes speed, limits pauses and converts', () => {
    const r = run(['trim', sample, '-o', at('t.cast'), '--cut', '10-25', '--speed', '30-45=4', '--idle', '1.5', '-f', '2']);
    expect(r.code).toBe(0);
    expect(r.err).not.toMatch(/Note/);
    expect(read('t.cast').version).toBe(2);
    expect(duration(read('t.cast'))).toBeLessThan(25);
  });
  it('keeps a part, with times of the original recording', () => {
    for (const mode of ['auto', 'snapshot', 'replay']) {
      expect(run(['trim', sample, '-o', at('p.cast'), '--start', '5', '--end', '30', '--mode', mode]).code).toBe(0);
      expect(duration(read('p.cast'))).toBeCloseTo(25, 1);
    }
  });
  it('says when a range goes past the end, and refuses one that starts there', () => {
    const r = run(['trim', sample, '--speed', '40-60=4']);
    expect([r.code, r.err]).toEqual([0, expect.stringContaining('--speed 40-60 goes past the end')]);
    for (const args of [['--cut', '100-120'], ['--speed', '100-120=2'], ['--start', '100']]) {
      const bad = run(['trim', sample, ...args]);
      expect([bad.code, bad.err, bad.out]).toEqual([2, expect.stringContaining('after the end of the recording'), '']);
    }
  });
});

describe('settings file', () => {
  const RANDOM = ['q7Zp', '2LmX', '9vBt', '4KsR', '8nHw', '3YcD'].join('');
  const recording = [
    '{"version":3,"term":{"cols":80,"rows":6}}',
    JSON.stringify([1, 'o', `Acme Corp API_TOKEN=public-demo-value\r\n`]),
    JSON.stringify([1, 'o', `mail ${FAKE.email} id ${RANDOM}\r\n`]),
  ].join('\n');
  const folder = (settings?: string) => {
    const d = mkdtempSync(join(dir, 'team-'));
    writeFileSync(join(d, 'demo.cast'), recording);
    if (settings !== undefined) writeFileSync(join(d, 'castredact.json'), settings);
    return d;
  };
  const kinds = (err: string) => err.split('\n').filter((l) => l.startsWith('  ')).map((l) => l.trim().split(':')[0]);

  it('is used when it is in the current folder, and says so', () => {
    const d = folder('{"words": ["acme corp"], "skip": ["email"], "allow": ["public-demo-value"]}');
    const r = run(['scrub', 'demo.cast', '--check'], undefined, d);
    expect(r.err).toContain('Using settings from castredact.json.');
    expect(kinds(r.err)).toEqual(['Your word']);
    expect(r.code).toBe(1);
    // Without the file the same recording gives the other findings.
    expect(kinds(run(['scrub', 'demo.cast', '--check'], undefined, folder()).err)).toEqual(['Password or key setting', 'Email address']);
    const off = run(['scrub', 'demo.cast', '--check', '--no-settings'], undefined, d);
    expect(off.err).not.toContain('Using settings');
    expect(kinds(off.err)).toContain('Email address');
    expect(kinds(off.err)).not.toContain('Your word');
  });
  it('can be named, and command line options are added to it', () => {
    const d = folder();
    writeFileSync(join(d, 'team.json'), '{"skip": ["email"], "random": true}');
    const r = run(['scrub', 'demo.cast', '--check', '--settings', 'team.json', '--allow', 'public-demo-value', '--word', 'acme'], undefined, d);
    expect(r.err).toContain('Using settings from team.json.');
    expect(kinds(r.err).sort()).toEqual(['Long random-looking text', 'Your word']);
    const clean = run(['scrub', 'demo.cast', '--settings', 'team.json'], undefined, d);
    expect(clean.code).toBe(0);
    expect(clean.out).not.toContain(RANDOM);
    expect(clean.out).toContain(FAKE.email);
  });
  it('flags random-looking text only with --random', () => {
    const d = folder();
    expect(kinds(run(['scrub', 'demo.cast', '--check'], undefined, d).err)).not.toContain('Long random-looking text');
    expect(kinds(run(['scrub', 'demo.cast', '--check', '--random'], undefined, d).err)).toContain('Long random-looking text');
    expect(run(['--kinds']).out).toMatch(/random-string\s+Long random-looking text \(only with --random\)/);
  });
  it('stops with 2 when the file is wrong or missing', () => {
    for (const [text, message] of [['{"word": []}', 'unknown entry "word"'], ['{"skip": ["emial"]}', 'unknown kind "emial"'], ['{oops', 'not valid JSON']]) {
      const r = run(['scrub', 'demo.cast', '--check'], undefined, folder(text));
      expect(r.code, text).toBe(2);
      expect(r.err, text).toContain(`castredact.json: `);
      expect(r.err, text).toContain(message);
      expect(r.out).toBe('');
    }
    const d = folder();
    expect(run(['scrub', 'demo.cast', '--settings', 'nowhere.json'], undefined, d).err).toContain('could not be read');
    expect(run(['scrub', 'demo.cast', '--settings', 'nowhere.json'], undefined, d).code).toBe(2);
    expect(run(['scrub', 'demo.cast', '--settings', 'x.json', '--no-settings'], undefined, d).code).toBe(2);
  });
});

it('writes an animated picture', () => {
  const r = run(['svg', sample, '-o', at('demo.svg')]);
  expect(r.code).toBe(0);
  expect(r.err).toMatch(/\d+ pictures, \d+ kB/);
  const svg = readFileSync(at('demo.svg'), 'utf8');
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg).toContain('@keyframes play');
  expect(svg).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org\/2000\/svg)[a-z]+\.[a-z]+\/\S*\.(js|css)/);
  expect(svg.length).toBeLessThan(300_000);
  const slow = run(['svg', sample, '--fps', '1']);
  expect(slow.out.length).toBeLessThan(svg.length);
  expect(run(['svg', sample, '--fps', '0']).code).toBe(2);
  expect(run(['svg', sample, '--fps', 'fast']).code).toBe(2);
  // A scrubbed recording gives a picture without the secrets.
  run(['scrub', sample, '-o', at('for-svg.cast')]);
  expect(run(['svg', sample]).out).toContain('not-a-real-password');
  expect(run(['svg', at('for-svg.cast')]).out).not.toMatch(/not-a-real-password|demo@example/);
});

it('writes a web page', () => {
  expect(run(['html', sample, '-o', at('p.html')]).code).toBe(0);
  expect(readFileSync(at('p.html'), 'utf8')).toContain('AsciinemaPlayer.create');
});

it('exits with 2 for wrong options and files that cannot be read', () => {
  writeFileSync(at('bad.cast'), 'hello');
  for (const args of [[], ['nope', sample], ['trim'], ['trim', at('missing.cast')], ['trim', at('bad.cast')], ['trim', sample, '--cut', '9-3'], ['scrub', sample, '--mask', 'x'], ['scrub', sample, '--skip', 'nope'], ['trim', sample, '--nope']]) {
    expect([args, run(args).code]).toEqual([args, 2]);
  }
});

it('refuses an option that the command would ignore', () => {
  // Someone who writes this expects the word to be gone from the page.
  for (const args of [['html', sample, '--word', 'staging'], ['svg', sample, '-w', 'staging'], ['trim', sample, '--drop-input'], ['trim', sample, '--check'], ['scrub', sample, '--cut', '1-2'], ['html', sample, '--fps', '5']]) {
    const r = run(args);
    expect(r.code, args.join(' ')).toBe(2);
    expect(r.err, args.join(' ')).toMatch(/--[a-z-]+ belongs to "castredact (scrub|trim|svg)" and does nothing with/);
    expect(r.out).toBe('');
  }
});

it('lists the same options in the help, the README and the code', () => {
  const options = (s: string) => [...new Set(s.match(/(?<![\w-])--[a-z]+(?:-[a-z]+)*/g))].sort();
  const code = [...readFileSync('src/cli.ts', 'utf8').matchAll(/'?([a-z-]+)'?: \{ type: '(?:string|boolean)'/g)].map((m) => `--${m[1]}`).sort();
  expect(code.length).toBeGreaterThan(15);
  expect(options(run(['--help']).out)).toEqual(code);
  const readme = readFileSync('README.md', 'utf8');
  for (const o of code) expect(readme).toContain(`${o}`);
  expect(run(['--version']).out.trim()).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
  expect(run(['--kinds']).out).toContain('private-key');
});
