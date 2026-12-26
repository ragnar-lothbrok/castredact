import type { Cast, CastEvent, CastHeader, CastVersion, Theme } from './types.js';

export class CastParseError extends Error {
  constructor(message: string, readonly line: number) {
    super(`Line ${line}: ${message}`);
    this.name = 'CastParseError';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const KNOWN = {
  2: ['version', 'width', 'height', 'timestamp', 'idle_time_limit', 'command', 'title', 'env', 'theme', 'tags'],
  3: ['version', 'term', 'timestamp', 'idle_time_limit', 'command', 'title', 'env', 'tags'],
};

function size(value: unknown, name: string): number {
  const n = num(value);
  if (n === undefined || !Number.isInteger(n) || n < 1 || n > 2000) {
    throw new CastParseError(`the header needs a valid ${name}`, 1);
  }
  return n;
}

function parseHeader(line: string): { version: CastVersion; header: CastHeader } {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new CastParseError('this does not look like an asciicast file (the first line is not JSON)', 1);
  }
  if (!isObj(raw)) throw new CastParseError('the first line must be a JSON object', 1);
  const version = raw.version;
  if (version === 1) {
    throw new CastParseError('asciicast version 1 is not supported. Convert it first with "asciinema convert"', 1);
  }
  if (version !== 2 && version !== 3) {
    throw new CastParseError(`asciicast version ${JSON.stringify(version)} is not supported`, 1);
  }

  const term = version === 3 && isObj(raw.term) ? raw.term : {};
  const env = isObj(raw.env)
    ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, String(v)]))
    : undefined;
  const themeRaw = version === 3 ? term.theme : raw.theme;
  const extra: Obj = {};
  for (const [k, v] of Object.entries(raw)) if (!KNOWN[version].includes(k)) extra[k] = v;

  const header: CastHeader = {
    cols: version === 3 ? size(term.cols, 'term.cols') : size(raw.width, 'width'),
    rows: version === 3 ? size(term.rows, 'term.rows') : size(raw.height, 'height'),
    termType: version === 3 ? str(term.type) : env?.TERM,
    termVersion: str(term.version),
    theme: isObj(themeRaw) ? (themeRaw as unknown as Theme) : undefined,
    timestamp: num(raw.timestamp),
    idleTimeLimit: num(raw.idle_time_limit),
    command: str(raw.command),
    title: str(raw.title),
    env,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : undefined,
    extra,
  };
  return { version, header };
}

/** Read an asciicast v2 or v3 file. */
export function parseCast(text: string): Cast {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const { version, header } = parseHeader(lines[0]);
  const events: CastEvent[] = [];
  const warnings: string[] = [];
  let last = lines.length - 1;
  while (last > 0 && !lines[last].trim()) last--;

  let clock = 0;
  let comments = 0;
  let backwards = 0;
  for (let i = 1; i <= last; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      comments++;
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      // A recording that was interrupted can end half way through a line.
      if (i === last) {
        warnings.push('The last line was incomplete and has been left out.');
        break;
      }
      throw new CastParseError('this event is not valid JSON', i + 1);
    }
    if (!Array.isArray(raw) || num(raw[0]) === undefined || typeof raw[1] !== 'string') {
      throw new CastParseError('an event must look like [time, "code", data]', i + 1);
    }
    if ((raw[1] === 'o' || raw[1] === 'i') && typeof raw[2] !== 'string') {
      throw new CastParseError('output and input events must hold text', i + 1);
    }
    let time = version === 3 ? clock + raw[0] : raw[0];
    if (time < clock) {
      time = clock;
      backwards++;
    }
    clock = time;
    events.push({ time, code: raw[1], data: raw[2] });
  }
  if (comments) warnings.push(`${comments} comment line${comments > 1 ? 's' : ''} will not be written on export.`);
  if (backwards) warnings.push(`${backwards} event${backwards > 1 ? 's' : ''} went back in time and ${backwards > 1 ? 'were' : 'was'} moved forward.`);
  return { version, header, events, warnings };
}

/** What would be lost or changed by writing this cast in the given version. */
export function conversionNotes(cast: Cast, version: CastVersion): string[] {
  const notes: string[] = [];
  if (version === 2 && cast.header.termVersion) {
    notes.push('Version 2 has no field for the terminal version, so it is left out.');
  }
  return notes;
}

const asciiSafe = (s: string) =>
  s.replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

function headerObject(cast: Cast, version: CastVersion): Obj {
  const h = cast.header;
  const { duration: oldDuration, ...extra } = h.extra;
  const common: Obj = {
    timestamp: h.timestamp,
    idle_time_limit: h.idleTimeLimit,
    command: h.command,
    title: h.title,
  };
  if (version === 3) {
    return {
      version: 3,
      term: { cols: h.cols, rows: h.rows, type: h.termType, version: h.termVersion, theme: h.theme },
      ...common,
      env: h.env,
      tags: h.tags,
      ...extra,
    };
  }
  const env = h.termType && !h.env?.TERM ? { ...h.env, TERM: h.termType } : h.env;
  return {
    version: 2,
    width: h.cols,
    height: h.rows,
    ...common,
    duration: oldDuration === undefined ? undefined : Math.round(duration(cast) * 1e6) / 1e6,
    env,
    theme: h.theme,
    tags: h.tags,
    ...extra,
  };
}

/** Write a cast as version 2 or 3. Defaults to the version it was read from. */
export function serializeCast(cast: Cast, version: CastVersion = cast.version): string {
  const out = [asciiSafe(JSON.stringify(headerObject(cast, version)))];
  // Version 3 stores intervals in milliseconds. Rounding the absolute time first
  // keeps rounding errors from adding up over a long recording.
  const unit = version === 3 ? 1e3 : 1e6;
  const digits = version === 3 ? 3 : 6;
  let prev = 0;
  for (const e of cast.events) {
    const ticks = Math.max(prev, Math.round(e.time * unit));
    const t = version === 3 ? ticks - prev : ticks;
    prev = ticks;
    out.push(`[${(t / unit).toFixed(digits)}, ${JSON.stringify(e.code)}, ${asciiSafe(JSON.stringify(e.data ?? ''))}]`);
  }
  return out.join('\n') + '\n';
}

export function duration(cast: Cast): number {
  return cast.events.length ? cast.events[cast.events.length - 1].time : 0;
}
