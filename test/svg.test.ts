import { describe, expect, it } from 'vitest';
import { redact, toSvg } from '../src/core/index.js';
import { FAKE, make } from './helpers.js';

const E = '\x1b';

/** Fails on tags that are not closed in order, which is what breaks an SVG file. */
function checkXml(svg: string) {
  const open: string[] = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) expect(open.pop(), `closing ${m[2]}`).toBe(m[2]);
    else open.push(m[2]);
  }
  expect(open).toEqual([]);
  expect(svg.replace(/&#\d+;/g, '')).not.toMatch(/&|<(?![a-zA-Z/])/);
}
const steps = (svg: string) => [...svg.match(/@keyframes play\{(.*)\}\n/)![1].matchAll(/([\d.]+)%\{transform:translateX\((-?\d+)px\)\}/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe('animated SVG', () => {
  it('has one picture for each change of the screen, at the right time', async () => {
    const { svg, frames } = await toSvg(make([[1, 'o', 'one'], [2, 'o', '\r\ntwo'], [3, 'o', ''], [4, 'o', '\r\nthree']]), { endPause: 0 });
    checkXml(svg);
    // A blank screen at the start, then three changes. The event that prints nothing adds none.
    expect(frames).toBe(4);
    expect(svg.match(/<g transform=/g)).toHaveLength(4);
    expect(steps(svg).map(([percent]) => percent)).toEqual([0, 25, 50, 100]);
    expect(steps(svg).map(([, x]) => x)).toEqual([0, -360, -720, -1080]);
    expect(svg).toContain('animation:play 4s step-end infinite');
    for (const word of ['>one<', '>two<', '>three<']) expect(svg).toContain(word);
  });
  it('draws each different row once and uses it again', async () => {
    const { svg } = await toSvg(make([[1, 'o', 'same line\r\n'], [2, 'o', 'next\r\n'], [3, 'o', 'last']]));
    expect(svg.match(/>same line</g)).toHaveLength(1);
    expect(svg.match(/<use /g)!.length).toBeGreaterThan(3);
  });
  it('keeps colours, styles and places', async () => {
    const { svg } = await toSvg(make([[1, 'o', `ab ${E}[1;31mred${E}[0m ${E}[44mbg${E}[0m ${E}[38;2;1;2;3mrgb${E}[0m ${E}[7minv${E}[0m 日本`]]));
    checkXml(svg);
    expect(svg).toContain('fill="#cc0000" font-weight="bold">red<');
    // A fill in the style sheet would win over the colour written on each piece of text.
    expect(svg.match(/<style>[\s\S]*<\/style>/)![0]).not.toMatch(/fill/);
    expect(svg).toContain('<g class="strip" fill="#dfe5ea"');
    expect(svg).toContain('fill="#3465a4"/>');
    expect(svg).toContain('fill="#010203">rgb<');
    expect(svg).toMatch(/<rect x="[\d.]+" width="25.2" height="18" fill="#dfe5ea"\/><text[^>]*fill="#14181d">inv</);
    // "red" starts in column 3, and a wide character takes two columns.
    expect(svg).toContain('<text x="25.2" y="13" textLength="25.2"');
    expect(svg).toMatch(/textLength="16.8"[^>]*>日</);
  });
  it('uses the colours of the recording when it has them', async () => {
    const theme = { fg: '#111111', bg: '#eeeeee', palette: '#000000:#aa0000:#00aa00:#aaaa00:#0000aa:#aa00aa:#00aaaa:#aaaaaa' };
    const { svg } = await toSvg(make([[1, 'o', `${E}[32mok${E}[92mbright`]], { theme }));
    expect(svg).toContain('rx="6" fill="#eeeeee"');
    expect(svg).toContain('fill="#00aa00">ok<');
    expect(svg).toContain('fill="#00aa00">bright<');
  });
  it('writes text safely', async () => {
    const { svg } = await toSvg(make([[1, 'o', '<script>alert(1)</script> & "q" \x00\x07']], { title: '<b>&' }));
    checkXml(svg);
    expect(svg).not.toContain('<script');
    expect(svg).toContain('<title>&#60;b&#62;&#38;</title>');
  });
  it('lowers the rate to stay under the limit, and joins quick changes', async () => {
    const events = Array.from({ length: 400 }, (_, i): [number, string, unknown] => [i * 0.02, 'o', `\r\n${i}`]);
    const quick = await toSvg(make(events), { fps: 10 });
    expect(quick.frames).toBeLessThanOrEqual(82);
    expect(quick.fps).toBe(10);
    const capped = await toSvg(make(events), { fps: 10, maxFrames: 30 });
    expect(capped.frames).toBeLessThanOrEqual(30);
    expect(capped.fps).toBeLessThan(10);
    checkXml(capped.svg);
    expect(capped.svg).toContain('>399<');
  });
  it('shortens pauses when the recording asks for it, and grows with a resize', async () => {
    const { svg } = await toSvg(make([[1, 'o', 'a'], [61, 'o', 'b'], [62, 'r', '50x10'], [63, 'o', 'c']], { idleTimeLimit: 2 }), { endPause: 1 });
    expect(svg).toContain('animation:play 6s');
    expect(svg).toContain('viewBox="0 0 444 204"');
  });
  it('does not contain a secret that was scrubbed', async () => {
    const typed = [...`export K=${FAKE.aws}`].map((ch, i): [number, string, unknown] => [i * 0.3, 'o', ch]);
    const before = await toSvg(make(typed, { cols: 60, rows: 4 }));
    const after = await toSvg(redact(make(typed, { cols: 60, rows: 4 })).cast);
    expect(before.svg).toContain(FAKE.aws);
    for (let i = 0; i + 5 <= FAKE.aws.length; i++) expect(after.svg).not.toContain(FAKE.aws.slice(i, i + 5));
    expect(after.svg).toContain('export K=********************');
  });
});
