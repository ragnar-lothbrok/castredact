// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCast, parseSettings, serializeCast, type Cast } from '../src/core/index.js';
import { FAKE, make } from './helpers.js';

const preview = vi.hoisted(() => ({ shown: [] as number[], loaded: undefined as unknown, selected: '' }));
// Only the drawing of the terminal is replaced. Everything else is the page as it is.
vi.mock('../web/preview.js', () => ({
  Preview: class {
    load(c: unknown) { preview.loaded = c; }
    show(t: number) { preview.shown.push(t); }
    selection() { return preview.selected; }
    clearSelection() { preview.selected = ''; }
  },
}));

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const click = (id: string) => $(id).click();
/** Lets the page finish what the last click started. */
const rest = () => new Promise((r) => setTimeout(r));
const status = () => $('status').textContent;
const cast = () => preview.loaded as Cast;
const text = () => cast().events.filter((e) => e.code === 'o').map((e) => e.data).join('');
const findings = () => [...document.querySelectorAll('#findings li code')].map((e) => e.textContent);
const key = (k: string, more: KeyboardEventInit = {}) => $('timeline').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
const shown = () => $<HTMLElement>('clock').textContent;
const isOpen = (id: string) => $<HTMLDialogElement>(id).open;
const until = (f: () => unknown) => vi.waitFor(() => { if (!f()) throw new Error(`not yet: ${f}`); }, { timeout: 20_000, interval: 5 });
const pick = (id: string, name: string, content: string) => {
  const input = $<HTMLInputElement>(id);
  Object.defineProperty(input, 'files', { configurable: true, value: [{ name, text: async () => content }] });
  input.dispatchEvent(new Event('change'));
};
const fill = (id: string, value: string) => { $<HTMLInputElement>(id).value = value; $(id).dispatchEvent(new Event('change')); };
const choose = (value: string) => { const r = document.querySelector<HTMLInputElement>(`input[name=kind][value=${JSON.stringify(value)}]`)!; r.checked = true; r.dispatchEvent(new Event('change')); };
async function open(c: Cast, name = 'demo.cast') {
  pick('file', name, serializeCast(c, 3));
  await until(() => $('file-name').textContent === name && text() === c.events.filter((e) => e.code === 'o').map((e) => e.data).join(''));
}

const saved: { name: string; blob: Blob }[] = [];
const contents = async (i = -1) => Buffer.from(await new Promise<ArrayBuffer>((done) => { const r = new FileReader(); r.onload = () => done(r.result as ArrayBuffer); r.readAsArrayBuffer(saved.at(i)!.blob); }));

beforeAll(async () => {
  document.body.innerHTML = readFileSync('web/index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  let blob: Blob;
  Object.assign(URL, { createObjectURL: (b: Blob) => { blob = b; return 'blob:test'; }, revokeObjectURL() {} });
  HTMLAnchorElement.prototype.click = function () { saved.push({ name: this.download, blob }); };
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); },
    close(this: HTMLDialogElement) { if (this.open) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); } },
  });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  globalThis.matchMedia = (() => ({ addEventListener() {} })) as never;
  globalThis.confirm = () => true;
  await import('../web/main.js');
});

const secrets = () => make([[1, 'o', 'DB_PASSWORD=not-a-real-one\r\n'], [3, 'o', `key ${FAKE.aws}\r\n`], [9, 'o', 'pin blue-horse-42\r\n']], { cols: 60 });
beforeEach(async () => {
  $<HTMLTextAreaElement>('words').value = '';
  for (const d of ['review-dialog', 'export-dialog']) $<HTMLDialogElement>(d).close();
  pick('settings-file', 'empty.json', '{}');
  await until(() => status()?.startsWith('Using the settings from empty.json'));
  await open(secrets());
  saved.length = 0;
});

it('starts with the sample recording', async () => {
  const sample = readFileSync('examples/deploy-demo.cast', 'utf8');
  pick('file', 'deploy-demo.cast', sample);
  await until(() => $('file-name').textContent === 'deploy-demo.cast');
  expect($('scan-info').textContent).toBe('Found 4 possible secrets.');
});

describe('opening', () => {
  it('says what is wrong with a file it cannot read, and keeps the open one', async () => {
    pick('file', 'notes.txt', 'hello');
    await until(() => status()?.startsWith('Could not open notes.txt.'));
    expect($('status').className).toContain('warn');
    expect($('file-name').textContent).toBe('demo.cast');
  });
  it('asks before edits are lost', async () => {
    const ask = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    click('add-marker');
    pick('file', 'other.cast', serializeCast(make([[1, 'o', 'other']]), 3));
    await until(() => ask.mock.calls.length);
    await Promise.resolve();
    expect($('file-name').textContent).toBe('demo.cast');
    ask.mockRestore();
  });
});

describe('editing', () => {
  it('cuts the selection, and undo and redo go back and forth', async () => {
    fill('from', '4'); fill('to', '8');
    expect($<HTMLButtonElement>('cut').disabled).toBe(false);
    click('cut');
    await until(() => shown()?.endsWith('0:05.0'));
    expect($<HTMLButtonElement>('cut').disabled).toBe(true);
    click('undo');
    expect(shown()).toMatch(/0:09\.0$/);
    expect(status()).toBe('Undid: Cut 0:04.0 to 0:08.0.');
    click('redo');
    expect(shown()).toMatch(/0:05\.0$/);
  });
  it('keeps a part, changes speed and shortens pauses', async () => {
    fill('from', '2'); fill('to', '6');
    $<HTMLSelectElement>('factor').value = '4';
    click('speed');
    expect(shown()).toMatch(/0:06\.0$/);
    click('undo');
    fill('idle', '1'); click('limit');
    expect(status()).toBe('Pauses are now 1s at most. Saved 6.0s.');
    click('limit');
    expect(status()).toBe('No pause is longer than 1s.');
    click('undo');
    fill('from', '2'); fill('to', '5');
    click('keep');
    await until(() => shown()?.endsWith('0:03.0') || shown()?.endsWith('0:01.0'));
    expect(text()).not.toContain('blue-horse');
  });
  it('adds, renames and removes a marker', () => {
    click('add-marker');
    const name = document.querySelector<HTMLInputElement>('#markers input')!;
    name.value = 'Start'; name.dispatchEvent(new Event('change'));
    expect(cast().events.find((e) => e.code === 'm')?.data).toBe('Start');
    [...document.querySelectorAll<HTMLButtonElement>('#markers button')].find((b) => b.textContent === 'Remove')!.click();
    expect(cast().events.some((e) => e.code === 'm')).toBe(false);
  });
  it('follows the keys in the README', () => {
    key('Home'); key('ArrowRight'); expect(shown()).toMatch(/^0:00\.5/);
    key('ArrowRight', { shiftKey: true }); expect(shown()).toMatch(/^0:05\.5/);
    key('i'); key('End'); key('o');
    expect([$<HTMLInputElement>('from').value, $<HTMLInputElement>('to').value]).toEqual(['5.5', '9']);
    key('m'); expect(document.querySelectorAll('#markers li')).toHaveLength(1);
    key('z', { ctrlKey: true }); expect(document.querySelectorAll('#markers li')).toHaveLength(0);
    key('z', { ctrlKey: true, shiftKey: true }); expect(document.querySelectorAll('#markers li')).toHaveLength(1);
    key(' '); expect($('play').textContent).toBe('Pause');
    key(' '); expect($('play').textContent).toBe('Play');
  });
});

describe('secrets', () => {
  it('replaces the ticked ones and leaves the others', () => {
    expect(findings()).toEqual(['not-a-real-one', FAKE.aws]);
    document.querySelector<HTMLInputElement>('#findings input')!.click();
    expect($('redact').textContent).toBe('Replace 1 with ***');
    click('redact');
    expect(text()).toContain('not-a-real-one');
    expect(text()).not.toContain(FAKE.aws);
    expect(status()).toBe('Replaced 1 secret. A second scan did not find it again.');
  });
  it('looks for your own words', () => {
    $<HTMLTextAreaElement>('words').value = 'blue-horse';
    click('scan');
    expect(status()).toBe('Found 3 possible secrets.');
    click('redact');
    expect(text()).toContain('pin **********-42');
  });
  it('hides selected text everywhere, and keeps it out of the word list', async () => {
    click('hide-selection');
    await rest();
    expect(status()).toBe('Select some text in the preview first.');
    preview.selected = 'blue-horse-42';
    click('hide-selection');
    expect(text()).toContain('pin *************');
    expect($<HTMLTextAreaElement>('words').value).toBe('');
    expect(findings()).toHaveLength(2);
  });
  it('removes typed input only when there is some', async () => {
    expect($('drop-input').hidden).toBe(true);
    await open(make([[1, 'i', 'x'], [2, 'o', 'typed here']]));
    expect($('drop-input').hidden).toBe(false);
    click('drop-input');
    expect(cast().events.map((e) => e.code)).toEqual(['o']);
  });
});

describe('review one by one', () => {
  const ready = () => until(() => !$<HTMLButtonElement>('review-skip').disabled);
  const next = async (button: string, count: string) => { await ready(); click(button); await until(() => $('review-count').textContent === count); await ready(); };
  it('shows before and after, and does what each button says', async () => {
    click('review');
    await until(() => $('review-before').textContent?.includes('not-a-real-one'));
    expect($('review-after').textContent).toBe('DB_PASSWORD=**************');
    await next('review-allow', 'Finding 2 of 2');
    await until(() => $('review-before').textContent?.includes(FAKE.aws));
    await ready();
    click('review-replace');
    await until(() => !isOpen('review-dialog'));
    expect(status()).toBe('Reviewed 2 findings: replaced 1, marked 1 as not a secret, skipped 0.');
    expect(text()).toContain('not-a-real-one');
    expect(text()).not.toContain(FAKE.aws);
    expect(findings()).toEqual([]);
    expect($('allow-info').textContent).toContain('1 value is marked as not a secret');
    click('allow-clear');
    expect(findings()).toEqual(['not-a-real-one']);
  });
  it('forgets the marks when another recording is opened', async () => {
    click('review');
    await until(() => $('review-before').textContent?.includes('not-a-real-one'));
    await next('review-allow', 'Finding 2 of 2');
    click('review-skip');
    await until(() => !isOpen('review-dialog'));
    expect(findings()).toEqual([FAKE.aws]);
    await open(secrets(), 'second.cast');
    expect(findings()).toEqual(['not-a-real-one', FAKE.aws]);
  });
  it('ignores a second click until the next finding is on screen', async () => {
    click('review');
    await until(() => $('review-before').textContent?.includes('not-a-real-one'));
    await ready();
    click('review-skip');
    expect($<HTMLButtonElement>('review-replace').disabled).toBe(true);
    click('review-replace');
    await ready();
    expect($('review-count').textContent).toBe('Finding 2 of 2');
    expect(text()).toContain(FAKE.aws);
  });
  it('does not let keys change the recording behind the dialog', async () => {
    fill('from', '4'); fill('to', '8');
    click('review');
    const before = cast();
    for (const k of ['Delete', 'Backspace', 'm', ' ', 'End']) key(k);
    key('z', { ctrlKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(cast()).toBe(before);
    expect($('play').textContent).toBe('Play');
  });
});

describe('settings file', () => {
  it('is used when opened, and saved with what was marked', async () => {
    pick('settings-file', 'team.json', '{"words": ["blue-horse-42"], "skip": ["assignment"], "allow": ["x-1"], "random": true}');
    await until(() => status()?.startsWith('Using the settings from team.json.'));
    expect(findings()).toEqual([FAKE.aws, 'blue-horse-42']);
    click('review');
    await until(() => $('review-before').textContent?.includes(FAKE.aws));
    await until(() => !$<HTMLButtonElement>('review-allow').disabled);
    click('review-allow');
    await until(() => $('review-count').textContent === 'Finding 2 of 2');
    $<HTMLDialogElement>('review-dialog').close();
    click('settings-save');
    expect(saved.at(-1)!.name).toBe('castredact.json');
    expect(parseSettings((await contents()).toString())).toEqual({ words: ['blue-horse-42'], skip: ['assignment'], allow: ['x-1', FAKE.aws], random: true });
    // Saved marks belong to the settings now, so they stay for the next recording.
    await open(secrets(), 'next.cast');
    expect(findings()).toEqual(['blue-horse-42']);
  });
  it('is refused when it is wrong, and nothing changes', async () => {
    pick('settings-file', 'bad.json', '{"wordz": []}');
    await until(() => status()?.startsWith('Could not use bad.json.'));
    expect(findings()).toHaveLength(2);
  });
  it('follows the ticks under "What to look for"', () => {
    const tick = (label: string) => [...document.querySelectorAll<HTMLLabelElement>('#kind-list label')].find((l) => l.textContent!.startsWith(label))!.querySelector('input')!.click();
    tick('AWS access key ID');
    expect(findings()).toEqual(['not-a-real-one']);
    tick('AWS access key ID');
    expect(findings()).toHaveLength(2);
  });
});

describe('export', () => {
  const save = async () => { const n = saved.length; click('download'); await until(() => saved.length > n && !$<HTMLButtonElement>('download').disabled); return saved.at(-1)!; };
  it('warns when a secret is still there, also after undo', async () => {
    click('export');
    expect($('export-check').textContent).toContain('still contains 2 possible secrets');
    expect($('download').textContent).toBe('Download anyway');
    $<HTMLDialogElement>('export-dialog').close();
    preview.selected = 'blue-horse-42';
    click('hide-selection'); await rest(); click('redact'); await rest(); click('export');
    expect($('export-check').textContent).toContain('nothing was found');
    $<HTMLDialogElement>('export-dialog').close();
    click('undo'); click('undo'); click('export');
    // The hidden text has no known shape. It is found because it was hidden once.
    expect($('export-check').textContent).toContain('your word');
  });
  it('saves every file type without the secrets', async () => {
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      return { fillRect() {}, fillText() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
    } as never;
    click('redact');
    const types: [string, string, string, string][] = [
      ['3', 'demo-edited.cast', 'application/x-asciicast', '{"version":3'],
      ['2', 'demo-edited.cast', 'application/x-asciicast', '{"version":2'],
      ['html', 'demo.html', 'text/html', '<!doctype html>'],
      ['svg', 'demo.svg', 'image/svg+xml', '<svg xmlns'],
      ['gif', 'demo.gif', 'image/gif', 'GIF89a'],
    ];
    for (const [value, name, type, start] of types) {
      click('export'); choose(value);
      $<HTMLInputElement>('title').value = 'A title';
      const file = await save();
      expect([file.name, file.blob.type]).toEqual([name, type]);
      const body = (await contents()).toString('latin1');
      expect(body.toLowerCase().startsWith(start.toLowerCase()), value).toBe(true);
      expect(body, value).not.toContain(FAKE.aws);
      if (value === '3') expect(parseCast(body).header.title).toBe('A title');
      expect(isOpen('export-dialog')).toBe(false);
      expect(status()).toBe(`Saved ${name}.`);
    }
  });
  it('says so when a file cannot be made', async () => {
    HTMLCanvasElement.prototype.getContext = (() => { throw new Error('No canvas.'); }) as never;
    click('export'); choose('gif'); click('download');
    await until(() => $('export-check').textContent?.includes('could not be saved. No canvas.'));
    expect(isOpen('export-dialog')).toBe(true);
    await until(() => !$<HTMLButtonElement>('download').disabled);
  });
});

it('keeps nothing in the browser', () => {
  expect([localStorage.length, sessionStorage.length, document.cookie, location.hash]).toEqual([0, 0, '', '']);
});
