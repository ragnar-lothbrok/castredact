import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { duration, parseCast } from '../src/core/index.js';

const sample = 'examples/deploy-demo.cast';
const dir = mkdtempSync(join(tmpdir(), 'castredact-'));
const at = (name: string) => join(dir, name);
const run = (args: string[], input?: string) => {
  const r = spawnSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8', input });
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
