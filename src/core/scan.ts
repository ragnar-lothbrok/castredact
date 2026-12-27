import { Grid, type RowText } from './grid.js';
import { EscapeParser, charWidth } from './parser.js';
import { OPTIONAL_KINDS, PATTERNS, REWIND, SECRET_NAME, SECRET_PROMPT, type Pattern } from './patterns.js';
import { parseSize } from './size.js';
import type { Cast, CastHeader } from './types.js';

export interface ScanOptions {
  /** Extra words or phrases to find, such as a customer or host name. Upper and lower case are treated the same. */
  words?: string[];
  /** Pattern ids to leave out, for example "email". See PATTERNS. */
  skip?: string[];
  /** Values that are known not to be secrets. They are never reported. */
  allow?: string[];
  /** Also report long random-looking text that matches no known format. Gives more false matches. */
  random?: boolean;
}

export type Place = 'screen' | 'input' | 'title or link' | 'marker' | 'header' | 'other event';

export interface Finding {
  /** Stays the same between scans of the same recording. */
  id: string;
  kind: string;
  label: string;
  value: string;
  random: boolean;
  places: Place[];
  /** Time of the first event that holds part of it. Undefined when it is only in the header. */
  firstTime?: number;
  /** Number of recorded characters that belong to it, counting redraws. */
  characters: number;
  /** For each text in the recording, the character positions to hide. */
  marks: Map<number, Set<number>>;
}

/** A piece of text in the recording that can be changed: an event's data or a header field. */
interface Slot {
  text: string;
  place: Place;
  time?: number;
  event?: number;
  path: (string | number)[];
  /** A resize event. It is never changed, but it matters for where text lands. */
  resize?: boolean;
}

/** Reconstructed text, and where each of its characters is stored. */
interface Source {
  text: string;
  slot: Int32Array | number[];
  offset: Int32Array | number[];
}

class SourceBuilder implements Source {
  private parts: string[] = [];
  slot: number[] = [];
  offset: number[] = [];
  add(char: string, slot: number, offset: number) {
    this.parts.push(char);
    for (let i = 0; i < char.length; i++) {
      this.slot.push(slot);
      this.offset.push(offset + i);
    }
  }
  tail(n: number) {
    return this.parts.slice(-n).join('');
  }
  get text() {
    if (this.parts.length > 1) this.parts = [this.parts.join('')];
    return this.parts[0] ?? '';
  }
}

interface Ref {
  slot: number;
  offset: number;
}

const compact = (s: string) => s.replace(/[\s\x01]+/g, '');
const GRAM = 8;
const PUBLIC_PREFIX = /^(?:github_pat_|sk-proj-|sk-ant-[a-z0-9]+-|[sr]k_(?:live|test)_|dckr_pat_|do[opr]_v1_|-+BEGIN)/;

function collectSlots(cast: Cast): Slot[] {
  const slots: Slot[] = [];
  const walk = (value: unknown, path: (string | number)[], base: Omit<Slot, 'text' | 'path'>) => {
    if (typeof value === 'string') slots.push({ ...base, text: value, path });
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i], base));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, [...path, k], base);
  };
  cast.events.forEach((e, event) => {
    const place: Place = e.code === 'o' ? 'screen' : e.code === 'i' ? 'input' : e.code === 'm' ? 'marker' : 'other event';
    walk(e.data, [], { place, time: e.time, event, resize: e.code === 'r' });
  });
  const { theme: _theme, ...header } = cast.header;
  walk(header, [], { place: 'header' });
  return slots;
}

/** Everything the scanner needs to know about a recording, with escape codes worked out. */
class Reader {
  readonly slots: Slot[];
  readonly sources: { source: Source; place?: Place }[] = [];
  readonly grid: Grid;
  readonly prompts: { value: string; refs: Ref[] }[] = [];
  readonly clipboard: { source: Source; decoded: string }[] = [];

  constructor(cast: Cast, onScreen: (row: RowText, grid: Grid) => void) {
    this.slots = collectSlots(cast);
    this.grid = new Grid(cast.header.cols, cast.header.rows, (row) => onScreen(row, this.grid));
    const output = new SourceBuilder();
    const input = new SourceBuilder();
    let time = 0;

    const outParser = new EscapeParser<Ref>({
      print: (ch, ref) => {
        output.add(ch, ref.slot, ref.offset);
        this.grid.print(ch, ref.slot, ref.offset, time);
      },
      control: (code) => {
        if (code === 8) output.add(REWIND, -1, 0);
        else if (code === 10 || code === 13) output.add('\n', -1, 0);
        else if (code === 9) output.add(' ', -1, 0);
        this.grid.control(code);
      },
      esc: (inter, final) => {
        if (!inter && 'DEMc8'.includes(final)) output.add('\n', -1, 0);
        this.grid.esc(inter, final);
      },
      csi: (prefix, params, inter, final) => {
        if (!prefix && !inter) {
          if ('DG`u'.includes(final)) output.add(REWIND, -1, 0);
          else if ('Ca'.includes(final)) output.add(' ', -1, 0);
          else if ('ABEFHfdre'.includes(final)) output.add('\n', -1, 0);
        }
        this.grid.csi(prefix, params, inter, final);
      },
      text: (chars) => this.addControlText(chars),
    });

    // Typed text, once as it was typed and once with backspaces applied.
    let line: { char: string; ref: Ref }[] = [];
    const edited = new SourceBuilder();
    const endLine = () => {
      for (const { char, ref } of line) edited.add(char, ref.slot, ref.offset);
      edited.add('\n', -1, 0);
      line = [];
    };
    let prompt: { typed: Ref[]; value: string[] } | undefined;
    const endPrompt = () => {
      if (prompt?.value.length) this.prompts.push({ value: prompt.value.join(''), refs: prompt.typed });
      prompt = undefined;
    };
    const inParser = new EscapeParser<Ref>({
      print: (char, ref) => {
        input.add(char, ref.slot, ref.offset);
        line.push({ char, ref });
        if (!prompt && SECRET_PROMPT.test(output.tail(160).split('\n').pop()!)) prompt = { typed: [], value: [] };
        prompt?.typed.push(ref);
        prompt?.value.push(char);
      },
      control: (code) => {
        if (code === 8 || code === 0x7f) {
          input.add(REWIND, -1, 0);
          line.pop();
          prompt?.value.pop();
        } else {
          input.add('\n', -1, 0);
          if (code === 0x15) line = [];
          else endLine();
          endPrompt();
        }
      },
      esc: () => {},
      csi: () => {},
      text: (chars) => this.addControlText(chars),
    });

    this.slots.forEach((s, slot) => {
      if (s.resize) {
        const size = parseSize(s.text);
        if (size) this.grid.resize(size.cols, size.rows);
        return;
      }
      const parser = s.place === 'screen' ? outParser : s.place === 'input' ? inParser : undefined;
      if (!parser) {
        const b = new SourceBuilder();
        b.add(s.text, slot, 0);
        this.sources.push({ source: b });
        return;
      }
      time = s.time!;
      let offset = 0;
      for (const ch of s.text) {
        parser.push(ch, { slot, offset });
        offset += ch.length;
      }
      if (s.place === 'screen') this.grid.scan();
    });
    outParser.finish();
    inParser.finish();
    endPrompt();
    endLine();
    this.sources.push({ source: output }, { source: input }, { source: edited });
  }

  private addControlText(chars: { char: string; ref: Ref }[]) {
    const text = chars.map((c) => c.char).join('');
    const clip = /^52;[^;]*;/.exec(text);
    const b = new SourceBuilder();
    for (const c of clip ? chars.slice(clip[0].length) : chars) b.add(c.char, c.ref.slot, c.ref.offset);
    if (clip) {
      let decoded = '';
      try {
        decoded = new TextDecoder().decode(Uint8Array.from(atob(b.text.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
      } catch {
        // Not valid base64, so there is nothing readable in it.
      }
      this.clipboard.push({ source: b, decoded });
    } else this.sources.push({ source: b, place: 'title or link' });
  }
}

interface Match {
  pattern: Pattern;
  value: string;
  start: number;
}

function wordPatterns(words: string[] = []): Pattern[] {
  return words
    .map((w) => w.trim())
    .filter((w) => w.length > 1)
    .map((w) => ({
      id: 'word',
      label: 'Your word',
      regex: new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'dgiu'),
      random: false,
    }));
}

function findIn(text: string, patterns: Pattern[]): Match[] {
  const out: Match[] = [];
  for (const pattern of patterns) {
    for (const m of text.matchAll(pattern.regex)) {
      const group = m[1] !== undefined ? 1 : m[2] !== undefined ? 2 : 0;
      const value = m[group];
      const start = m.indices![group]![0];
      if (/^[\s*•█░]*$/.test(value)) continue;
      if (pattern.accept && !pattern.accept(value, text, start)) continue;
      out.push({ pattern, value, start });
    }
  }
  return out;
}

const alnum = /[A-Za-z0-9]/;

/** Find other copies of a known secret, including pieces left behind when a line is redrawn. */
function sweep(text: string, f: Pick<Finding, 'kind' | 'value' | 'random'>): [number, number][] {
  const out: [number, number][] = [];
  const value = f.value.trim();
  if (f.random && compact(value).length >= GRAM) {
    const known = PUBLIC_PREFIX.exec(value)?.[0].length ?? 0;
    const grams = new Set<string>();
    for (let i = 0; i + GRAM <= value.length; i++) {
      const g = value.slice(i, i + GRAM);
      if (i + GRAM > known && !/[\s\x01*]/.test(g) && new Set(g).size > 3) grams.add(g);
    }
    for (let i = 0; i + GRAM <= text.length; i++) if (grams.has(text.slice(i, i + GRAM))) out.push([i, i + GRAM]);
    return out;
  }
  if (value.length < (f.kind === 'word' ? 2 : 6)) return out;
  const fold = (s: string) => (f.kind === 'word' && s.toLowerCase().length === s.length ? s.toLowerCase() : s);
  const hay = fold(text);
  const needle = fold(value);
  const alone = (a: number, b: number) => f.kind === 'word' || !(alnum.test(text[a - 1] ?? '') || alnum.test(text[b] ?? ''));
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (alone(i, i + needle.length)) out.push([i, i + needle.length]);
  }
  // A start of the value that is cut off by a backwards move is a half-typed copy.
  const head = needle.slice(0, 4);
  for (let i = hay.indexOf(head); i >= 0; i = hay.indexOf(head, i + 1)) {
    let n = 4;
    while (n < needle.length && hay[i + n] === needle[n]) n++;
    if (n < needle.length && text[i + n] === REWIND) out.push([i, i + n]);
  }
  return out;
}

function build(cast: Cast, options: ScanOptions) {
  const wanted = (id: string) => !options.skip?.includes(id) && (options.random || !OPTIONAL_KINDS.includes(id));
  const patterns = [...PATTERNS.filter((p) => wanted(p.id)), ...wordPatterns(options.words)];
  const found = new Map<string, Finding>();
  const get = (p: Pick<Pattern, 'id' | 'label' | 'random'>, value: string): Finding => {
    const id = `${p.id}:${p.id === 'word' ? value.toLowerCase() : value}`;
    let f = found.get(id);
    if (!f) {
      f = { id, kind: p.id, label: p.label, value, random: p.random, places: [], characters: 0, marks: new Map() };
      found.set(id, f);
    }
    return f;
  };
  const mark = (f: Finding, slot: number, offset: number) => {
    if (slot < 0) return;
    let set = f.marks.get(slot);
    if (!set) f.marks.set(slot, (set = new Set()));
    set.add(offset);
  };
  const markRange = (f: Finding, s: Source, start: number, end: number) => {
    const text = s.text;
    for (let i = start; i < end; i++) if (!/\s/.test(text[i])) mark(f, s.slot[i], s.offset[i]);
  };

  // What the terminal showed, line by line.
  const plain = new Set<string>();
  const reader = new Reader(cast, ({ text, ids }, grid) => {
    if (plain.has(text)) return;
    const matches = findIn(text, patterns);
    if (!matches.length) {
      plain.add(text);
      return;
    }
    const { glyphs } = grid;
    for (const m of matches) {
      const f = get(m.pattern, m.value);
      let layer = ids.slice(m.start, m.start + m.value.length);
      for (const id of layer) if (id && glyphs[id].char.trim()) mark(f, glyphs[id].slot, glyphs[id].offset);
      // Go back through earlier drawings of the same text in the same cells.
      for (let depth = 0; depth < 2000; depth++) {
        layer = layer.map((id) => (id && glyphs[glyphs[id].under].char === glyphs[id].char ? glyphs[id].under : 0));
        let any = false;
        for (let i = 0; i < layer.length; ) {
          let j = i;
          while (j < layer.length && layer[j]) j++;
          if (j - i >= Math.min(3, layer.length)) {
            any = true;
            for (let k = i; k < j; k++) mark(f, glyphs[layer[k]].slot, glyphs[layer[k]].offset);
          } else layer.fill(0, i, j);
          i = j + 1;
        }
        if (!any) break;
      }
    }
  });

  // The same text as one stream, which also holds what was overwritten or scrolled away.
  for (const { source } of reader.sources) {
    for (const m of findIn(source.text, patterns)) markRange(get(m.pattern, m.value), source, m.start, m.start + m.value.length);
  }
  if (!options.skip?.includes('hidden-prompt')) {
    for (const p of reader.prompts) {
      if (/^[*•█░]*$/.test(p.value)) continue;
      const f = get({ id: 'hidden-prompt', label: 'Typed at a password prompt', random: false }, p.value);
      for (const r of p.refs) mark(f, r.slot, r.offset);
    }
  }
  if (!options.skip?.includes('env')) {
    reader.slots.forEach((s, slot) => {
      if (s.place !== 'header' || s.path[0] !== 'env' || !SECRET_NAME.test(String(s.path[1])) || /^[*•█░\s]*$/.test(s.text)) return;
      const f = get({ id: 'env', label: 'Environment variable', random: false }, s.text);
      for (let i = 0; i < s.text.length; i++) mark(f, slot, i);
    });
  }
  if (!options.skip?.includes('clipboard')) {
    for (const { source, decoded } of reader.clipboard) {
      if (/^\0*$/.test(decoded) && /^[A=]*$/.test(source.text)) continue;
      const f = get({ id: 'clipboard', label: 'Text sent to the clipboard', random: false }, decoded || source.text);
      markRange(f, source, 0, source.text.length);
    }
  }
  return { reader, found, markRange };
}

const absorb = (into: Finding, from: Finding) => {
  for (const [slot, set] of from.marks) {
    const target = into.marks.get(slot);
    if (target) for (const o of set) target.add(o);
    else into.marks.set(slot, new Set(set));
  }
};

/** Find likely secrets. Pattern matching misses things, so treat the result as help, not proof. */
export function scan(cast: Cast, options: ScanOptions = {}): Finding[] {
  const { reader, found, markRange } = build(cast, options);

  // While a secret is typed, each longer version is found in turn. Keep the longest one.
  const order = Object.fromEntries([...PATTERNS.map((p) => p.id), 'hidden-prompt', 'env', 'word', 'clipboard'].map((id, i) => [id, i]));
  const all = [...found.values()].sort((a, b) => b.value.length - a.value.length || order[a.kind] - order[b.kind]);
  const kept: Finding[] = [];
  for (const f of all) {
    const generic = f.kind === 'assignment' || f.kind === 'hidden-prompt' || f.kind === 'env' || f.kind === 'auth-header';
    const parent =
      f.kind === 'word' || f.kind === 'clipboard'
        ? undefined
        : kept.find((k) => (k.kind === f.kind || (generic && k.kind !== 'clipboard' && k.kind !== 'word')) && k.value.startsWith(f.value));
    if (parent) absorb(parent, f);
    else kept.push(f);
  }

  for (const f of kept) {
    if (f.kind === 'clipboard') continue;
    for (const { source } of reader.sources) for (const [a, b] of sweep(source.text, f)) markRange(f, source, a, b);
  }

  for (const f of kept) {
    const places = new Set<Place>();
    f.characters = 0;
    for (const [slot, set] of f.marks) {
      const s = reader.slots[slot];
      places.add(s.place);
      f.characters += set.size;
      if (s.time !== undefined) f.firstTime = Math.min(f.firstTime ?? Infinity, s.time);
    }
    for (const { source, place } of reader.sources) {
      if (place && source.slot.some((slot, i) => f.marks.get(slot)?.has(source.offset[i]))) places.add(place);
    }
    f.places = [...places];
  }
  const allowed = new Set(options.allow?.map((v) => v.trim()));
  const known = kept.filter((f) => f.kind !== 'random-string' && f.kind !== 'word');
  return kept
    .filter((f) => !allowed.has(f.value.trim()))
    // A random-looking piece of something that was already found under its real name adds nothing.
    .filter((f) => f.kind !== 'random-string' || !known.some((k) => k.value.includes(f.value) || f.value.includes(k.value)))
    .sort((a, b) => (a.firstTime ?? -1) - (b.firstTime ?? -1) || order[a.kind] - order[b.kind]);
}

export const MASKS = ['*', '•', '█', '░'];

/** Replace the marked characters. Every replacement takes as many columns as the original. */
export function applyMask(cast: Cast, findings: Finding[], mask = '*'): Cast {
  if (!MASKS.includes(mask)) throw new RangeError(`The mask must be one of ${MASKS.join(' ')}`);
  const slots = collectSlots(cast);
  const hide = new Map<number, Map<number, string>>();
  for (const f of findings) {
    for (const [slot, set] of f.marks) {
      let m = hide.get(slot);
      if (!m) hide.set(slot, (m = new Map()));
      for (const o of set) if (m.get(o) !== 'A') m.set(o, f.kind === 'clipboard' ? 'A' : mask);
    }
  }
  const events = [...cast.events];
  const header = structuredClone(cast.header);
  const cloned = new Set<number>();
  for (const [slot, marks] of hide) {
    const s = slots[slot];
    let text = '';
    let offset = 0;
    for (const ch of s.text) {
      const m = marks.get(offset);
      text += m === undefined || (m === 'A' && ch === '=') ? ch : m.repeat(charWidth(ch));
      offset += ch.length;
    }
    if (s.event !== undefined && !cloned.has(s.event)) {
      events[s.event] = structuredClone(events[s.event]);
      cloned.add(s.event);
    }
    let target = (s.event === undefined ? header : events[s.event]) as unknown as Record<string | number, unknown>;
    const path = s.event === undefined ? s.path : ['data', ...s.path];
    for (const key of path.slice(0, -1)) target = target[key] as typeof target;
    target[path.at(-1)!] = text;
  }
  return { ...cast, header: header as CastHeader, events };
}

/**
 * Scan a cast again after redaction. Returns anything that is still there: copies of the
 * secrets that were removed, and new matches. Pass the findings the user chose to keep in
 * `ignore` so they are not reported.
 */
export function verify(cast: Cast, removed: Finding[], options: ScanOptions = {}, ignore: Finding[] = []): Finding[] {
  return stillThere(cast, removed, scan(cast, options), ignore);
}

/** The work of verify, for a caller that has already scanned this cast. */
function stillThere(cast: Cast, removed: Finding[], found: Finding[], ignore: Finding[]): Finding[] {
  const keep = new Set(ignore.map((f) => f.id));
  const left = found.filter((f) => !keep.has(f.id) && !ignore.some((k) => k.value.startsWith(f.value)));
  const seen = new Set(left.map((f) => f.id));
  const { reader } = build(cast, { skip: [...PATTERNS.map((p) => p.id), 'hidden-prompt', 'env', 'clipboard'] });
  for (const f of removed) {
    if (seen.has(f.id) || f.kind === 'clipboard') continue;
    if (reader.sources.some(({ source }) => sweep(source.text, f).length)) left.push(f);
  }
  return left;
}

export interface RedactOptions extends ScanOptions {
  mask?: string;
  /** Choose which findings to remove. All of them by default. */
  select?: (f: Finding) => boolean;
}

export interface RedactResult {
  cast: Cast;
  removed: Finding[];
  kept: Finding[];
  /** What the second scan still found. Empty means nothing castredact can recognise is left. */
  remaining: Finding[];
}

/** Scan, replace, then scan the result again. */
export function redact(cast: Cast, options: RedactOptions = {}): RedactResult {
  const { mask, select = () => true, ...scanOptions } = options;
  let current = cast;
  const removed: Finding[] = [];
  let kept: Finding[] = [];
  // The scan of the final result, when the loop ends on one. It saves verify a full pass.
  let last: Finding[] | undefined;
  // Hiding one secret can uncover another match, so go again if the first pass left something.
  for (let pass = 0; pass < 3; pass++) {
    const findings = scan(current, scanOptions);
    const chosen = findings.filter(select);
    kept = findings.filter((f) => !select(f));
    if (!chosen.length) {
      last = findings;
      break;
    }
    current = applyMask(current, chosen, mask);
    removed.push(...chosen);
  }
  return { cast: current, removed, kept, remaining: stillThere(current, removed, last ?? scan(current, scanOptions), kept) };
}
