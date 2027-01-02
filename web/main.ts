import './style.css';
import sample from '../examples/deploy-demo.cast?raw';
import {
  addMarker, conversionNotes, cut, duration, emptySettings, History, KINDS, limitIdle, listMarkers, moveMarker, parseCast, parseSettings, redact, removeInput, removeMarker,
  renameMarker, scan, screenAt, serializeCast, serializeSettings, SETTINGS_FILE, setSpeed, toGif, toHtml, toSvg, trim, verify, wordFromSelection,
  type Cast, type CastVersion, type CutResult, type Finding, type ScanOptions, type Settings,
} from '../src/core/index.js';
import { Preview } from './preview.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $<HTMLButtonElement>(id);
const input = (id: string) => $<HTMLInputElement>(id);

const preview = new Preview($('screen'), $('term'));
const timeline = $('timeline');
const canvas = $<HTMLCanvasElement>('track');

let history: History<Cast>;
let fileName = '';
let total = 0;
let now = 0;
let playing = false;
let range: [number, number] | undefined;
let findings: Finding[] = [];
let removed: Finding[] = [];
const unticked = new Set<string>();
let working = false;
let saved: Cast;

const cast = () => history.value;
const clock = (t: number) => `${Math.floor(t / 60)}:${(Math.floor((t % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const words = () => $<HTMLTextAreaElement>('words').value.split('\n').map((w) => w.trim()).filter(Boolean);
// What to look for. Kept only while the page is open; the reader can save it to a file.
let settings: Settings = emptySettings();
// Values marked as not a secret in this recording. They do not carry over to the next one,
// where the same text could be a real secret, unless the reader saves them to the settings file.
let marked: string[] = [];
const allowed = () => [...new Set([...settings.allow, ...marked])];
const scanOptions = (): ScanOptions => ({ words: words(), skip: settings.skip, allow: allowed(), random: settings.random });
const round = (t: number) => Math.round(t * 100) / 100;

function say(text: string, warn = false) {
  $('status').textContent = text;
  $('status').classList.toggle('warn', warn);
}

// Opening ---------------------------------------------------------------

function open(text: string, name: string) {
  let next: Cast;
  try {
    next = parseCast(text);
  } catch (e) {
    say(`Could not open ${name}. ${(e as Error).message}`, true);
    return;
  }
  setPlaying(false);
  history = new History(next);
  saved = next;
  fileName = name;
  now = 0;
  range = undefined;
  removed = [];
  marked = [];
  unticked.clear();
  if (next.header.idleTimeLimit) input('idle').value = String(next.header.idleTimeLimit);
  say(next.warnings.join(' '));
  refresh();
  runScan();
  // Start on a frame that shows something.
  seek(Math.min(duration(next), next.events.find((e) => e.code === 'o')?.time ?? 0));
}

async function openFile(file: File | undefined) {
  if (!file) return;
  if (history && cast() !== saved && !confirm('Open another file? Your edits have not been exported.')) return;
  open(await file.text(), file.name);
}

// Editing ---------------------------------------------------------------

function commit(next: Cast, label: string) {
  if (next === cast()) return;
  history.push(next, label);
  refresh();
  runScan();
}

function refresh() {
  const c = cast();
  total = duration(c);
  now = Math.min(now, total);
  if (range) range = range[0] < total ? [range[0], Math.min(range[1], total)] : undefined;
  preview.load(c);
  $('file-name').textContent = fileName;
  $('file-info').textContent = `version ${c.version}, ${c.header.cols}x${c.header.rows}, ${plural(c.events.length, 'event')}`;
  for (const [id, label] of [['undo', history.undoLabel], ['redo', history.redoLabel]] as const) {
    button(id).disabled = !label;
    button(id).title = label ?? '';
  }
  timeline.setAttribute('aria-valuemax', total.toFixed(1));
  const hasInput = c.events.some((e) => e.code === 'i');
  button('drop-input').hidden = !hasInput;
  $('idle-info').textContent = c.header.idleTimeLimit
    ? `The file also tells players to shorten pauses to ${c.header.idleTimeLimit}s. That setting is kept.`
    : '';
  drawTrack();
  drawMarkers();
  drawRange();
  seek(now);
}

async function busy(work: () => Promise<void> | void) {
  if (working) return;
  working = true;
  document.body.style.cursor = 'progress';
  try {
    await work();
  } catch (e) {
    say((e as Error).message, true);
  } finally {
    working = false;
    document.body.style.cursor = '';
  }
}

function applyCut(r: CutResult, label: string, at: number) {
  range = undefined;
  now = at;
  commit(r.cast, label);
  say(
    r.method === 'replay'
      ? 'Done. A snapshot would not have looked the same here, so the removed output is still in the file and plays in an instant. Scan for secrets before you share it.'
      : r.method === 'snapshot'
        ? 'Done. The screen after the cut looks the same as before, and the removed output is gone from the file.'
        : 'Done.',
    r.method === 'replay',
  );
}

const doCut = () =>
  busy(async () => {
    if (!range) return;
    const [a, b] = range;
    applyCut(await cut(cast(), a, b), `Cut ${clock(a)} to ${clock(b)}`, a);
  });

// Playback --------------------------------------------------------------

function seek(t: number) {
  now = Math.max(0, Math.min(total, t));
  preview.show(now);
  $('playhead').style.left = `${total ? (now / total) * 100 : 0}%`;
  $('clock').textContent = `${clock(now)} / ${clock(total)}`;
  timeline.setAttribute('aria-valuenow', now.toFixed(1));
  timeline.setAttribute('aria-valuetext', clock(now));
}

let lastFrame = 0;
function frame(at: number) {
  if (!playing) return;
  seek(now + (at - lastFrame) / 1000);
  lastFrame = at;
  if (now >= total) setPlaying(false);
  else requestAnimationFrame(frame);
}

function setPlaying(on: boolean) {
  if (on && now >= total) seek(0);
  playing = on;
  $('play').textContent = on ? 'Pause' : 'Play';
  if (on) {
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }
}

// Timeline --------------------------------------------------------------

function drawTrack() {
  const { width, height } = timeline.getBoundingClientRect();
  if (!width) return;
  const dpr = devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const g = canvas.getContext('2d')!;
  g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const x = (t: number) => (total ? (t / total) * width : 0);

  // Long pauses.
  g.font = '11px system-ui, sans-serif';
  g.textAlign = 'center';
  let prev = 0;
  for (const e of cast().events) {
    if (e.code === 'm') continue;
    if (e.time - prev > 2) {
      const a = x(prev);
      const w = x(e.time) - a;
      g.save();
      g.beginPath();
      g.rect(a, 0, w, height - 18);
      g.clip();
      g.strokeStyle = color('--line');
      for (let i = a - height; i < a + w; i += 7) {
        g.moveTo(i, height);
        g.lineTo(i + height, 0);
      }
      g.stroke();
      g.restore();
      const label = `${(e.time - prev).toFixed(1)}s`;
      if (w > 34) {
        const tw = g.measureText(label).width + 8;
        g.fillStyle = color('--panel');
        g.fillRect(a + w / 2 - tw / 2, 14, tw, 16);
        g.fillStyle = color('--soft');
        g.fillText(label, a + w / 2, 26);
      }
    }
    prev = e.time;
  }

  // How much was written at each moment.
  const bins = new Float64Array(Math.ceil(width / 3) + 1);
  for (const e of cast().events) if (e.code === 'o') bins[Math.floor(x(e.time) / 3)] += (e.data as string).length;
  g.fillStyle = color('--bar');
  const room = height - 30;
  bins.forEach((n, i) => {
    if (n) {
      const h = Math.min(room, 5 + Math.log2(1 + n) * 5);
      g.fillRect(i * 3, height - 20 - h, 2, h);
    }
  });

  // Time scale.
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => x(s) > 56) ?? 7200;
  g.fillStyle = color('--soft');
  for (let t = step; x(t) < width - 18; t += step) {
    g.fillText(clock(t).replace(/\.0$/, ''), x(t), height - 5);
    g.fillRect(x(t), height - 19, 1, 4);
  }
}

function drawRange() {
  const box = $('selection');
  box.hidden = !range;
  if (range) {
    box.style.left = `${(range[0] / total) * 100}%`;
    box.style.width = `${((range[1] - range[0]) / total) * 100}%`;
  }
  if (document.activeElement !== input('from')) input('from').value = range ? String(round(range[0])) : '';
  if (document.activeElement !== input('to')) input('to').value = range ? String(round(range[1])) : '';
  for (const id of ['cut', 'keep', 'speed', 'clear']) button(id).disabled = !range;
}

function select(a: number, b: number) {
  const lo = Math.max(0, Math.min(a, b));
  const hi = Math.min(total, Math.max(a, b));
  range = hi - lo > 0.001 ? [lo, hi] : undefined;
  drawRange();
}

const timeAt = (e: PointerEvent) => {
  const r = timeline.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
};

timeline.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  const startX = e.clientX;
  const start = timeAt(e);
  let dragging = false;
  timeline.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => {
    if (!dragging && Math.abs(m.clientX - startX) < 5) return;
    dragging = true;
    select(start, timeAt(m));
    seek(timeAt(m));
  };
  const done = () => {
    timeline.removeEventListener('pointermove', move);
    timeline.removeEventListener('pointerup', up);
    timeline.removeEventListener('pointercancel', done);
  };
  const up = () => {
    done();
    if (!dragging) seek(start);
  };
  timeline.addEventListener('pointermove', move);
  timeline.addEventListener('pointerup', up);
  timeline.addEventListener('pointercancel', done);
});

function drawMarkers() {
  const list = listMarkers(cast());
  $('no-markers').hidden = list.length > 0;
  $('flags').replaceChildren(
    ...list.map((m) => {
      const flag = document.createElement('button');
      flag.type = 'button';
      flag.className = 'flag';
      flag.textContent = m.label || 'Marker';
      flag.title = 'Drag to move, click to jump';
      const place = (t: number) => {
        flag.style.left = `${total ? (t / total) * 100 : 0}%`;
        flag.classList.toggle('left', total > 0 && t / total > 0.8);
      };
      place(m.time);
      flag.addEventListener('pointerdown', (e) => {
        const from = e.clientX;
        let to: number | undefined;
        flag.setPointerCapture(e.pointerId);
        flag.onpointermove = (v) => {
          if (to === undefined && Math.abs(v.clientX - from) < 4) return;
          place((to = timeAt(v)));
          seek(to);
        };
        flag.onpointerup = () => {
          flag.onpointermove = flag.onpointerup = null;
          if (to !== undefined) commit(moveMarker(cast(), m.index, to), 'Move marker');
        };
      });
      flag.addEventListener('click', () => seek(Math.min(m.time, total)));
      return flag;
    }),
  );
  $('markers').replaceChildren(
    ...list.map((m) => {
      const li = document.createElement('li');
      const go = document.createElement('button');
      go.type = 'button';
      go.textContent = clock(m.time);
      go.addEventListener('click', () => seek(m.time));
      const name = document.createElement('input');
      name.type = 'text';
      name.value = m.label;
      name.setAttribute('aria-label', `Name of the marker at ${clock(m.time)}`);
      name.addEventListener('change', () => commit(renameMarker(cast(), m.index, name.value), 'Rename marker'));
      const here = document.createElement('button');
      here.type = 'button';
      here.textContent = 'Move here';
      here.title = 'Move this marker to the current position';
      here.addEventListener('click', () => commit(moveMarker(cast(), m.index, now), 'Move marker'));
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Remove';
      del.setAttribute('aria-label', `Remove the marker ${m.label}`);
      del.addEventListener('click', () => commit(removeMarker(cast(), m.index), 'Remove marker'));
      li.append(go, name, here, del);
      return li;
    }),
  );
}

// Secrets ---------------------------------------------------------------

const chosen = () => findings.filter((f) => !unticked.has(f.id));

function runScan() {
  findings = scan(cast(), scanOptions());
  drawFindings();
  drawSettings();
}

function drawFindings() {
  $('scan-info').textContent = findings.length
    ? `Found ${plural(findings.length, 'possible secret')}.`
    : removed.length && cast() !== saved
      ? 'Scanned again. Nothing is left that castredact can recognise.'
      : 'Nothing found.';
  $('findings').replaceChildren(
    ...findings.map((f, i) => {
      const li = document.createElement('li');
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.id = `finding-${i}`;
      tick.checked = !unticked.has(f.id);
      tick.addEventListener('change', () => {
        if (tick.checked) unticked.delete(f.id);
        else unticked.add(f.id);
        drawRedact();
      });
      const label = document.createElement('label');
      label.htmlFor = tick.id;
      label.textContent = f.label;
      const code = document.createElement('code');
      code.textContent = f.value.replace(/\s+/g, ' ').trim().slice(0, 200);
      const where = document.createElement('small');
      where.textContent = `Found in: ${f.places.join(', ')}`;
      label.append(code, where);
      li.append(tick, label);
      if (f.firstTime !== undefined) {
        const go = document.createElement('button');
        go.type = 'button';
        go.textContent = clock(f.firstTime);
        go.title = 'Go to where it first appears';
        go.addEventListener('click', () => seek(shownAt(f)));
        li.append(go);
      }
      return li;
    }),
  );
  drawRedact();
}

/** A time at which the finding is on the screen. Secrets can take a while to type, so this is the last character near the first one. */
function shownAt(f: Finding): number {
  const times = [...f.marks.keys()].map((slot) => slotTime(slot)).filter((t) => t >= f.firstTime! && t < f.firstTime! + 5);
  return Math.max(f.firstTime!, ...times.slice(0, 5000));
}

/** Text events are numbered in order, and each has one text unless its data is an object. */
function slotTime(slot: number): number {
  return cast().events.every((e) => typeof e.data === 'string') ? (cast().events[slot]?.time ?? 0) : 0;
}

function drawRedact() {
  const n = chosen().length;
  button('redact').hidden = !findings.length;
  button('review').hidden = !findings.length;
  button('redact').disabled = !n;
  button('redact').textContent = `Replace ${n === findings.length ? (n === 1 ? 'it' : `all ${n}`) : n} with ***`;
}

const doRedact = () =>
  busy(() => {
    const ids = new Set(chosen().map((f) => f.id));
    const r = redact(cast(), { ...scanOptions(), select: (f) => ids.has(f.id) });
    removed = [...removed, ...r.removed];
    commit(r.cast, 'Replace secrets');
    say(
      r.remaining.length
        ? `Replaced ${plural(r.removed.length, 'secret')}, but the second scan found ${plural(r.remaining.length, 'possible secret')}. Check the list.`
        : `Replaced ${plural(r.removed.length, 'secret')}. A second scan did not find ${r.removed.length === 1 ? 'it' : 'them'} again.`,
      r.remaining.length > 0,
    );
  });

// Hiding by hand ---------------------------------------------------------

const hideSelection = () =>
  busy(() => {
    const picked = wordFromSelection(preview.selection());
    if ('problem' in picked) return say(picked.problem, true);
    // Only this text is looked for, and it is not added to the word list, so it does not end up in a settings file.
    const r = redact(cast(), { words: [picked.word], skip: KINDS.map((k) => k.id), select: (f) => f.kind === 'word' });
    if (!r.removed.length) return say('That text was not found in the recording. Select it again within one line.', true);
    removed = [...removed, ...r.removed];
    preview.clearSelection();
    commit(r.cast, 'Hide selected text');
    say(
      r.remaining.length
        ? 'Replaced the selected text, but a second scan still found it somewhere. Check the recording.'
        : `Replaced the selected text everywhere it appeared (${plural(picked.word.length, 'character')}). A second scan did not find it again.`,
      r.remaining.length > 0,
    );
  });

// Settings ----------------------------------------------------------------

function drawSettings() {
  const n = allowed().length;
  $('allow-info').hidden = !n;
  $('allow-info').firstElementChild!.textContent = `${plural(n, 'value')} ${n === 1 ? 'is' : 'are'} marked as not a secret and no longer listed.`;
  $('kind-list').replaceChildren(
    ...KINDS.map((k) => {
      const optional = k.id === 'random-string';
      const label = document.createElement('label');
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.checked = optional ? settings.random : !settings.skip.includes(k.id);
      tick.addEventListener('change', () => {
        if (optional) settings = { ...settings, random: tick.checked };
        else settings = { ...settings, skip: tick.checked ? settings.skip.filter((id) => id !== k.id) : [...settings.skip, k.id] };
        runScan();
        say(findings.length ? `Found ${plural(findings.length, 'possible secret')}.` : 'Nothing found.');
      });
      const li = document.createElement('li');
      label.append(tick, optional ? `${k.label} (finds more, and more that is harmless)` : k.label);
      li.append(label);
      return li;
    }),
  );
}

async function openSettings(file: File | undefined) {
  if (!file) return;
  try {
    const next = parseSettings(await file.text());
    $<HTMLTextAreaElement>('words').value = next.words.join('\n');
    settings = { ...next, words: [] };
    runScan();
    say(`Using the settings from ${file.name}. Found ${plural(findings.length, 'possible secret')}.`);
  } catch (e) {
    say(`Could not use ${file.name}. ${(e as Error).message}`, true);
  }
}

function save(text: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function saveSettings() {
  settings = { ...settings, allow: allowed() };
  marked = [];
  save(serializeSettings({ ...settings, words: words() }), SETTINGS_FILE, 'application/json');
  say(`Saved ${SETTINGS_FILE}. Keep it next to your recordings, and the command line tool will use it too.`);
}

// Review one by one ---------------------------------------------------------

let reviewing: { ids: string[]; at: number; replaced: number; allowed: number; skipped: number } | undefined;
const reviewDialog = () => $<HTMLDialogElement>('review-dialog');

async function showReview() {
  const r = reviewing;
  if (!r) return;
  let f: Finding | undefined;
  // A finding can be gone by now, when replacing an earlier one also removed it.
  while (r.at < r.ids.length && !(f = findings.find((x) => x.id === r.ids[r.at]))) r.at++;
  if (!f) {
    reviewing = undefined;
    reviewDialog().close();
    say(`Reviewed ${plural(r.ids.length, 'finding')}: replaced ${r.replaced}, marked ${r.allowed} as not a secret, skipped ${r.skipped}.`);
    return;
  }
  $('review-count').textContent = `Finding ${r.at + 1} of ${r.ids.length}`;
  const code = document.createElement('code');
  code.textContent = f.value.replace(/\s+/g, ' ').trim().slice(0, 200);
  $('review-what').replaceChildren(`${f.label}: `, code);
  const after = redact(cast(), { ...scanOptions(), select: (x) => x.id === f!.id }).cast;
  let rows: [string, string][] = [];
  if (f.firstTime !== undefined) {
    const time = shownAt(f);
    const [a, b] = await Promise.all([screenAt(cast(), time), screenAt(after, time)]);
    const [before, then] = [a.text(), b.text()];
    a.dispose();
    b.dispose();
    rows = before.map((line, i): [string, string] => [line, then[i] ?? '']).filter(([x, y]) => x !== y).slice(0, 8);
    if (reviewing !== r) return;
  }
  $('review-screens').hidden = !rows.length;
  $('review-before').textContent = rows.map(([x]) => x.trimEnd()).join('\n');
  $('review-after').textContent = rows.map(([, y]) => y.trimEnd()).join('\n');
  $('review-note').textContent = rows.length
    ? `Lines of the screen that change, at ${clock(shownAt(f))}. Found in: ${f.places.join(', ')}.`
    : `It is not on the screen. Found in: ${f.places.join(', ')}.`;
}

function startReview() {
  setPlaying(false);
  reviewing = { ids: findings.map((f) => f.id), at: 0, replaced: 0, allowed: 0, skipped: 0 };
  reviewDialog().showModal();
  void busy(nextReview);
}

/** Shows the next finding. The buttons wait until it is on screen, so a quick second click cannot decide about one nobody saw. */
async function nextReview() {
  const buttons = ['review-replace', 'review-allow', 'review-skip'].map(button);
  for (const b of buttons) b.disabled = true;
  await showReview();
  for (const b of buttons) b.disabled = false;
}

const review = (action: 'replace' | 'allow' | 'skip') =>
  busy(async () => {
    const r = reviewing;
    const f = r && findings.find((x) => x.id === r.ids[r.at]);
    if (!r || !f) return;
    if (action === 'replace') {
      const done = redact(cast(), { ...scanOptions(), select: (x) => x.id === f.id });
      removed = [...removed, ...done.removed];
      commit(done.cast, 'Replace secret');
      r.replaced++;
    } else if (action === 'allow') {
      marked = [...marked, f.value.trim()];
      runScan();
      r.allowed++;
    } else r.skipped++;
    r.at++;
    await nextReview();
  });

// Export ----------------------------------------------------------------

const kind = () => document.querySelector<HTMLInputElement>('input[name=kind]:checked')!.value;

function withTitle(): Cast {
  const title = input('title').value.trim();
  return title === (cast().header.title ?? '') ? cast() : { ...cast(), header: { ...cast().header, title: title || undefined } };
}

function checkExport() {
  const version = (Number(kind()) || cast().version) as CastVersion;
  // Read back exactly what will be written, and scan that. Undo can bring a secret back,
  // so anything removed earlier is looked for again.
  const written = parseCast(serializeCast(withTitle(), version));
  const left = verify(written, removed, scanOptions());
  const box = $('export-check');
  box.classList.toggle('warn', left.length > 0);
  box.textContent = [
    left.length
      ? `This file still contains ${plural(left.length, 'possible secret')}: ${[...new Set(left.map((f) => f.label.toLowerCase()))].join(', ')}. Cancel to replace ${left.length === 1 ? 'it' : 'them'}.`
      : 'The exported file was scanned and nothing was found. Pattern matching can miss secrets, so watch it once more before you share it.',
    ...conversionNotes(cast(), version),
  ].join(' ');
  button('download').textContent = left.length ? 'Download anyway' : 'Download';
}

async function download() {
  const c = withTitle();
  const base = fileName.replace(/\.(cast|json|txt)$/i, '') || 'recording';
  let text: BlobPart;
  let name: string;
  if (kind() === 'html') {
    const [js, css, license] = await Promise.all([
      import('../node_modules/asciinema-player/dist/bundle/asciinema-player.min.js?raw'),
      import('../node_modules/asciinema-player/dist/bundle/asciinema-player.css?raw'),
      import('../node_modules/asciinema-player/LICENSE?raw'),
    ]);
    text = toHtml(c, { js: js.default, css: css.default, license: license.default });
    name = `${base}.html`;
  } else if (kind() === 'svg') {
    text = (await toSvg(c)).svg;
    name = `${base}.svg`;
  } else if (kind() === 'gif') {
    const r = await toGif(c, (width, height) => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true })!);
    text = r.gif as Uint8Array<ArrayBuffer>;
    name = `${base}.gif`;
  } else {
    text = serializeCast(c, Number(kind()) as CastVersion);
    name = `${base}-edited.cast`;
  }
  const types: Record<string, string> = { html: 'text/html', svg: 'image/svg+xml', gif: 'image/gif' };
  save(text, name, types[kind()] ?? 'application/x-asciicast');
  if (c !== cast()) commit(c, 'Change title');
  saved = cast();
  $<HTMLDialogElement>('export-dialog').close();
  say(`Saved ${name}.`);
}

// Wiring ----------------------------------------------------------------

const click = (id: string, f: () => void) => $(id).addEventListener('click', f);
const setFrom = () => select(now, range && range[1] > now ? range[1] : total);
const setTo = () => select(range && range[0] < now ? range[0] : 0, now);
const mark = () => {
  commit(addMarker(cast(), now, `Marker ${listMarkers(cast()).length + 1}`), 'Add marker');
  say(`Added a marker at ${clock(now)}.`);
};
const undo = () => history.undo() && (refresh(), runScan(), say(`Undid: ${history.redoLabel}.`));
const redo = () => history.redo() && (refresh(), runScan(), say(`Did again: ${history.undoLabel}.`));

click('open', () => input('file').click());
input('file').addEventListener('change', () => {
  void openFile(input('file').files?.[0]);
  input('file').value = '';
});
click('play', () => setPlaying(!playing));
click('set-from', setFrom);
click('set-to', setTo);
click('add-marker', mark);
click('undo', undo);
click('redo', redo);
click('clear', () => {
  range = undefined;
  drawRange();
});
click('cut', doCut);
click('keep', () =>
  busy(async () => {
    if (range) applyCut(await trim(cast(), range[0], range[1] < total ? range[1] : Infinity), 'Keep only the selection', 0);
  }),
);
click('speed', () => {
  if (!range) return;
  const n = Number($<HTMLSelectElement>('factor').value);
  const [a, b] = range;
  const next = setSpeed(cast(), a, b, n);
  range = [a, a + (b - a) / n];
  commit(next, `Speed ${n}x`);
  say(`The selection now plays at ${n}x.`);
});
click('limit', () => {
  const max = input('idle').valueAsNumber;
  if (!(max >= 0)) return say('Enter the longest pause in seconds.', true);
  const before = total;
  const next = limitIdle(cast(), max);
  if (before - duration(next) < 0.001) return say(`No pause is longer than ${max}s.`);
  range = undefined;
  commit(next, `Pauses up to ${max}s`);
  say(`Pauses are now ${max}s at most. Saved ${(before - total).toFixed(1)}s.`);
});
click('scan', () => {
  runScan();
  say(findings.length ? `Found ${plural(findings.length, 'possible secret')}.` : 'Nothing found.');
});
click('redact', doRedact);
click('hide-selection', hideSelection);
click('review', startReview);
click('review-replace', () => review('replace'));
click('review-allow', () => review('allow'));
click('review-skip', () => review('skip'));
reviewDialog().addEventListener('close', () => (reviewing = undefined));
click('allow-clear', () => {
  settings = { ...settings, allow: [] };
  marked = [];
  runScan();
  say('Nothing is marked as not a secret any more.');
});
click('settings-open', () => input('settings-file').click());
input('settings-file').addEventListener('change', () => {
  void openSettings(input('settings-file').files?.[0]);
  input('settings-file').value = '';
});
click('settings-save', saveSettings);
click('drop-input', () => {
  commit(removeInput(cast()), 'Remove typed input');
  say('Removed everything that was recorded from the keyboard. The screen is unchanged.');
});
click('export', () => {
  setPlaying(false);
  input('title').value = cast().header.title ?? '';
  document.querySelector<HTMLInputElement>(`input[name=kind][value="${cast().version}"]`)!.checked = true;
  $<HTMLDialogElement>('export-dialog').showModal();
  checkExport();
});
for (const r of document.querySelectorAll('input[name=kind]')) r.addEventListener('change', checkExport);
input('title').addEventListener('input', checkExport);
input('title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') e.preventDefault();
});
click('download', () => {
  button('download').disabled = true;
  button('download').textContent = 'Saving';
  download()
    .catch((e: Error) => {
      $('export-check').classList.add('warn');
      $('export-check').textContent = `The file could not be saved. ${e.message}`;
    })
    .finally(() => {
      button('download').disabled = false;
      button('download').textContent = 'Download';
    });
});
for (const id of ['from', 'to']) {
  input(id).addEventListener('change', () => {
    const a = input('from').valueAsNumber;
    const b = input('to').valueAsNumber;
    if (b > a) select(a, b);
  });
}

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  // While a dialog is open, a key must not change the recording behind it.
  if (document.querySelector('dialog[open]') || t.closest('input, textarea, select')) return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === 'z') (e.shiftKey ? redo : undo)();
  else if ((e.metaKey || e.ctrlKey) && key === 'y') redo();
  else if (e.metaKey || e.ctrlKey || e.altKey) return;
  else if (key === ' ' && !t.closest('button, a')) setPlaying(!playing);
  else if (key === 'arrowleft') seek(now - (e.shiftKey ? 5 : 0.5));
  else if (key === 'arrowright') seek(now + (e.shiftKey ? 5 : 0.5));
  else if (key === 'home') seek(0);
  else if (key === 'end') seek(total);
  else if (key === 'i') setFrom();
  else if (key === 'o') setTo();
  else if (key === 'm') mark();
  else if (key === 'delete' || key === 'backspace') void doCut();
  else return;
  e.preventDefault();
});

let depth = 0;
addEventListener('dragenter', (e) => {
  if (e.dataTransfer?.types.includes('Files')) $('drop').hidden = ++depth < 1;
});
addEventListener('dragleave', () => {
  depth = Math.max(0, depth - 1);
  if (!depth) $('drop').hidden = true;
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  depth = 0;
  $('drop').hidden = true;
  void openFile(e.dataTransfer?.files[0]);
});
addEventListener('beforeunload', (e) => {
  if (cast() !== saved) e.preventDefault();
});
new ResizeObserver(drawTrack).observe(timeline);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawTrack);

open(sample, 'deploy-demo.cast');
