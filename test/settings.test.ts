import { describe, expect, it } from 'vitest';
import { emptySettings, mergeSettings, parseSettings, redact, scan, serializeSettings, toScanOptions, wordFromSelection } from '../src/core/index.js';
import { FAKE, make, out } from './helpers.js';

const wide = { cols: 100, rows: 10 };
// Built from pieces, like the other samples, so no complete key is in the repository.
const RANDOM = ['q7Zp', '2LmX', '9vBt', '4KsR', '8nHw', '3YcD'].join('');

describe('settings file', () => {
  it('is read and written back the same', () => {
    const s = parseSettings('{"words": ["Acme Corp", " acme corp ", "Acme Corp"], "skip": ["email"], "allow": ["hello-there"], "random": true}');
    expect(s).toEqual({ words: ['Acme Corp', 'acme corp'], skip: ['email'], allow: ['hello-there'], random: true });
    expect(parseSettings(serializeSettings(s))).toEqual(s);
    expect(parseSettings('{}')).toEqual(emptySettings());
  });
  it('refuses what it does not understand', () => {
    expect(() => parseSettings('nope')).toThrow(/not valid JSON/);
    expect(() => parseSettings('[]')).toThrow(/one JSON object/);
    expect(() => parseSettings('{"word": ["x"]}')).toThrow(/unknown entry "word"/);
    expect(() => parseSettings('{"words": "x"}')).toThrow(/list of texts/);
    expect(() => parseSettings('{"words": [1]}')).toThrow(/list of texts/);
    expect(() => parseSettings('{"skip": ["emial"]}')).toThrow(/unknown kind "emial"/);
    expect(() => parseSettings('{"random": "yes"}')).toThrow(/true or false/);
  });
  it('adds command line options to a file', () => {
    const merged = mergeSettings(parseSettings('{"words": ["one"], "skip": ["email"]}'), { words: ['two', 'one'], allow: ['x'], random: true });
    expect(merged).toEqual({ words: ['one', 'two'], skip: ['email'], allow: ['x'], random: true });
  });
  it('drives a scan', () => {
    const c = make([[1, 'o', `Acme Corp ${FAKE.email} DB_PASSWORD=not-a-real-one`]], wide);
    const options = toScanOptions(parseSettings('{"words": ["acme corp"], "skip": ["email"], "allow": ["not-a-real-one"]}'));
    expect(scan(c, options).map((f) => f.kind)).toEqual(['word']);
    expect(out(redact(c, options).cast)).toBe(`**** **** ${FAKE.email} DB_PASSWORD=not-a-real-one`);
  });
});

describe('values marked as not a secret', () => {
  const c = make([[1, 'o', 'API_TOKEN=public-demo-value\r\n'], [2, 'o', `key ${FAKE.aws}\r\n`]], wide);
  it('are not reported and not replaced', () => {
    expect(scan(c).map((f) => f.value)).toEqual(['public-demo-value', FAKE.aws]);
    const r = redact(c, { allow: ['public-demo-value'] });
    expect(r.removed.map((f) => f.value)).toEqual([FAKE.aws]);
    expect(out(r.cast)).toContain('API_TOKEN=public-demo-value');
    expect(r.remaining).toEqual([]);
  });
  it('must match the whole value', () => {
    expect(scan(c, { allow: ['public-demo'] })).toHaveLength(2);
  });
});

describe('long random-looking text', () => {
  const c = make([[1, 'o', `session ${RANDOM} started\r\n`]], wide);
  it('is only looked for when asked', () => {
    expect(scan(c)).toEqual([]);
    expect(scan(c, { random: true }).map((f) => [f.kind, f.value])).toEqual([['random-string', RANDOM]]);
    expect(scan(c, { random: true, skip: ['random-string'] })).toEqual([]);
  });
  it('is replaced, also when it was typed one key at a time', () => {
    const typed = make([...RANDOM].map((ch, i) => [i, 'o', ch]), wide);
    const r = redact(typed, { random: true });
    expect(r.remaining).toEqual([]);
    expect(out(r.cast)).toBe('*'.repeat(RANDOM.length));
  });
  it('is not reported twice for a secret that has a name', () => {
    const both = make([[1, 'o', `${FAKE.github}\r\n${FAKE.jwt}\r\n`]], wide);
    expect(scan(both, { random: true }).map((f) => f.kind)).toEqual(['github', 'jwt']);
  });
  it('leaves names, paths, hashes and ids alone', () => {
    const harmless = [
      'commit 3f786850e387550fdab836ed7e6dc881de23001b',
      'id 123e4567-e89b-12d3-a456-426614174000',
      'sha256:E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855',
      'open src/Core/Parser2/TerminalScreenBuffer/index',
      'call handleIncomingHttpRequest2ResponseStream now',
      'my_long_function_name_for_version2_Migration',
      'node_modules/Some-Package/dist/bundle-v12/Main',
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAaaaaaaaaaaaa11',
      'https://example.com/Docs/Getting-Started/Install-Guide-2025',
    ];
    for (const line of harmless) expect(scan(make([[1, 'o', line]], wide), { random: true }), line).toEqual([]);
  });
});

describe('text selected by hand', () => {
  it('becomes a word that is hidden everywhere', () => {
    const picked = wordFromSelection('  blue-horse  42 \n');
    expect(picked).toEqual({ word: 'blue-horse 42' });
    const c = make([[1, 'o', 'pin blue-horse 42\r\n'], [2, 'o', 'again: Blue-Horse'], [3, 'o', '  42!']], wide);
    const r = redact(c, { words: ['word' in picked ? picked.word : ''] });
    expect(out(r.cast)).toBe('pin ********** **\r\nagain: **********  **!');
    expect(r.remaining).toEqual([]);
  });
  it('may hold a hyphen, a slash or other signs', () => {
    for (const word of ['blue-horse', 'team/red', 'a.b*c', 'x(1)[2]{3}', 'cost$5^2|x', 'back\\slash']) {
      const c = make([[1, 'o', `see ${word} here`]], wide);
      expect(out(redact(c, { words: [word] }).cast), word).toBe(`see ${'*'.repeat(word.length)} here`);
    }
  });
  it('says why a selection cannot be used', () => {
    expect(wordFromSelection(' \n ')).toEqual({ problem: expect.stringContaining('Select some text') });
    expect(wordFromSelection('one\ntwo')).toEqual({ problem: expect.stringContaining('one line') });
    expect(wordFromSelection('x')).toEqual({ problem: expect.stringContaining('two characters') });
    expect(wordFromSelection('****')).toEqual({ problem: expect.stringContaining('already hidden') });
    expect(wordFromSelection('x'.repeat(201))).toEqual({ problem: expect.stringContaining('too long') });
  });
});
