#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  conversionNotes, cut, duration, emptySettings, KINDS, limitIdle, mergeSettings, parseCast, parseSettings, redact, removeInput, serializeCast, setSpeed, SETTINGS_FILE, SettingsError,
  toHtml, toScanOptions, toSvg, trim, type Cast, type CastVersion, type CutMode, type Finding,
} from './core/index.js';

const HELP = `castredact - edit asciinema recordings and remove secrets from them

Usage
  castredact trim <file> [options]     cut, speed up and shorten pauses
  castredact scrub <file> [options]    find secrets and replace them
  castredact html <file> [options]     write a web page that plays the recording
  castredact svg <file> [options]      write an animated picture of the recording

Use - as the file to read standard input. Without -o the result goes to standard output.

Options for every command
  -o, --output <file>    where to write the result
  -f, --format <2|3>     asciicast version to write (default: same as the input)
  -h, --help             show this text
      --version          show the version of castredact

Options for trim (all times are in seconds of the original recording)
  --start <time>         remove everything before this time
  --end <time>           remove everything after this time
  --cut <from-to>        remove a section, can be repeated
  --speed <from-to=n>    play a section n times faster, can be repeated
  --idle <seconds>       shorten longer pauses to this
  --mode <mode>          auto, snapshot or replay (default: auto)

Options for scrub
  -w, --word <text>      also remove this word or phrase, can be repeated
  --skip <kind>          leave out a kind of secret, can be repeated
  --mask <char>          * • █ or ░ (default: *)
  --drop-input           remove everything that was typed (input events)
  --check                only report. Exits with 1 when something is found
  --kinds                list the kinds of secret
  --allow <text>         a value that is not a secret, can be repeated
  --random               also flag long random-looking text. Finds more, and
                         more that is harmless
  --settings <file>      read words, kinds to skip and allowed values from this
                         file (default: castredact.json in the current folder,
                         when there is one)
  --no-settings          do not read castredact.json

Options for svg
  --fps <number>         most pictures per second, 0.5 to 30 (default: 10)

Pattern matching can miss secrets. Watch the result before you share it, and
replace any key that was ever shown in a recording.

Exit codes
  0  done, or nothing found with --check
  1  --check found something, or a second scan of the scrubbed result still did
  2  the options or the recording could not be used
`;

/** Options that only one command knows. Anywhere else they are refused, because ignoring one could leave a secret in the file. */
const OWN_OPTIONS: Record<string, string[]> = {
  trim: ['start', 'end', 'cut', 'speed', 'idle', 'mode'],
  scrub: ['word', 'skip', 'mask', 'drop-input', 'check', 'allow', 'random', 'settings', 'no-settings'],
  html: [],
  svg: ['fps'],
};

class UsageError extends Error {}
const say = (s: string) => process.stderr.write(s + '\n');

function seconds(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n) || n < 0) throw new UsageError(`${name} needs a number of seconds, not "${value}"`);
  return n;
}

function range(value: string, name: string): [number, number] {
  const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(value);
  if (!m || Number(m[2]) <= Number(m[1])) throw new UsageError(`${name} needs a range such as 10-25.5, not "${value}"`);
  return [Number(m[1]), Number(m[2])];
}

const peek = (f: Finding) => (f.value.length > 11 ? f.value.slice(0, 4).replace(/\s/g, ' ') + '...' : '(short value)') + `, ${f.value.length} characters`;
const report = (list: Finding[]) => {
  for (const f of list) say(`  ${f.label}: ${peek(f)}, in ${f.places.join(', ') || 'text'}${f.firstTime === undefined ? '' : `, from ${f.firstTime.toFixed(1)}s`}`);
};

async function main(argv: string[]): Promise<number> {
  const { values: v, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' }, format: { type: 'string', short: 'f' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
      start: { type: 'string' }, end: { type: 'string' }, cut: { type: 'string', multiple: true }, speed: { type: 'string', multiple: true }, idle: { type: 'string' }, mode: { type: 'string' },
      word: { type: 'string', short: 'w', multiple: true }, skip: { type: 'string', multiple: true }, mask: { type: 'string' }, 'drop-input': { type: 'boolean' }, check: { type: 'boolean' }, kinds: { type: 'boolean' },
      allow: { type: 'string', multiple: true }, random: { type: 'boolean' }, settings: { type: 'string' }, 'no-settings': { type: 'boolean' }, fps: { type: 'string' },
    },
  });
  const require = createRequire(import.meta.url);
  if (v.version) {
    console.log((require('../package.json') as { version: string }).version);
    return 0;
  }
  const kinds = KINDS.map((k) => [k.id, k.id === 'random-string' ? `${k.label} (only with --random)` : k.label]);
  if (v.kinds) {
    for (const [id, label] of kinds) console.log(id.padEnd(18) + label);
    return 0;
  }
  const [command, file] = positionals;
  if (v.help || !command) {
    process.stdout.write(HELP);
    return v.help ? 0 : 2;
  }
  if (!Object.hasOwn(OWN_OPTIONS, command)) throw new UsageError(`unknown command "${command}"`);
  for (const [owner, names] of Object.entries(OWN_OPTIONS)) {
    const wrong = owner === command ? undefined : names.find((n) => n in v);
    if (wrong) throw new UsageError(`--${wrong} belongs to "castredact ${owner}" and does nothing with "${command}"`);
  }
  if (!file || positionals.length > 2) throw new UsageError('give one recording to work on');
  if (v.format && v.format !== '2' && v.format !== '3') throw new UsageError('--format must be 2 or 3');
  if (v.mode && !['auto', 'snapshot', 'replay'].includes(v.mode)) throw new UsageError('--mode must be auto, snapshot or replay');
  for (const s of v.skip ?? []) if (!kinds.some(([id]) => id === s)) throw new UsageError(`unknown kind "${s}". See castredact --kinds`);

  let cast: Cast = parseCast(readFileSync(file === '-' ? 0 : file, 'utf8'));
  const format = (v.format ? Number(v.format) : cast.version) as CastVersion;
  const write = (text: string) => (v.output ? writeFileSync(v.output, text) : process.stdout.write(text));
  let status = 0;

  if (command === 'trim') {
    const before = duration(cast);
    const mode = (v.mode ?? 'auto') as CutMode;
    const start = seconds(v.start, '--start') ?? 0;
    const end = seconds(v.end, '--end') ?? Infinity;
    if (end <= start) throw new UsageError('--end must be later than --start');
    if (start >= before) throw new UsageError(`--start is after the end of the recording, which is ${before.toFixed(1)}s long`);
    const steps = [
      ...(v.cut ?? []).map((s) => ({ range: range(s, '--cut'), speed: 0 })),
      ...(v.speed ?? []).map((s) => {
        const [r, n] = s.split('=');
        if (!(Number(n) > 0)) throw new UsageError(`--speed needs a range and a number such as 10-20=4, not "${s}"`);
        return { range: range(r, '--speed'), speed: Number(n) };
      }),
    ].sort((a, b) => b.range[0] - a.range[0]);
    steps.forEach((s, i) => {
      if (i && s.range[1] > steps[i - 1].range[0]) throw new UsageError('--cut and --speed ranges must not overlap');
      if (s.range[0] < start || s.range[1] > end) throw new UsageError('--cut and --speed ranges must be between --start and --end');
    });
    for (const s of steps) {
      const name = `${s.speed ? '--speed' : '--cut'} ${s.range.join('-')}`;
      if (s.range[0] >= before) throw new UsageError(`${name} is after the end of the recording, which is ${before.toFixed(1)}s long`);
      if (s.range[1] > before) say(`Note: ${name} goes past the end of the recording, so it stops at ${before.toFixed(1)}s.`);
    }
    const methods = new Set<string>();
    // Working from the end keeps the earlier times valid.
    if (end < before) ({ cast } = await trim(cast, 0, end, mode));
    for (const s of steps) {
      if (s.speed) cast = setSpeed(cast, ...s.range, s.speed);
      else {
        const r = await cut(cast, ...s.range, mode);
        cast = r.cast;
        methods.add(r.exact ? r.method : 'inexact');
      }
    }
    if (start > 0) {
      const r = await trim(cast, start, Infinity, mode);
      cast = r.cast;
      methods.add(r.exact ? r.method : 'inexact');
    }
    const idle = seconds(v.idle, '--idle');
    if (idle !== undefined) cast = limitIdle(cast, idle);
    if (methods.has('replay')) say('Note: some removed output is still in the file, played in an instant, because a snapshot would not have looked the same.');
    if (methods.has('inexact')) say('Warning: a snapshot does not match the original screen exactly. Use --mode auto to avoid this.');
    say(`${before.toFixed(1)}s before, ${duration(cast).toFixed(1)}s after`);
  }

  if (command === 'scrub') {
    if (v['drop-input']) cast = removeInput(cast);
    if (v.settings && v['no-settings']) throw new UsageError('use --settings or --no-settings, not both');
    const path = v.settings ?? (!v['no-settings'] && existsSync(SETTINGS_FILE) ? SETTINGS_FILE : undefined);
    let settings = emptySettings();
    if (path) {
      let text: string;
      try {
        text = readFileSync(path, 'utf8');
      } catch {
        throw new UsageError(`the settings file ${path} could not be read`);
      }
      try {
        settings = parseSettings(text);
      } catch (e) {
        if (e instanceof SettingsError) throw new UsageError(`${path}: ${e.message}`);
        throw e;
      }
      say(`Using settings from ${path}.`);
    }
    settings = mergeSettings(settings, { words: v.word, skip: v.skip, allow: v.allow, random: v.random });
    const options = { ...toScanOptions(settings), mask: v.mask };
    const r = redact(cast, options);
    if (v.check) {
      say(r.removed.length ? `Found ${r.removed.length}:` : 'Nothing found. Pattern matching can miss secrets, so still watch the recording.');
      report(r.removed);
      return r.removed.length ? 1 : 0;
    }
    cast = r.cast;
    say(`Replaced ${r.removed.length}:`);
    report(r.removed);
    if (r.remaining.length) {
      say('Warning: the second scan still found something:');
      report(r.remaining);
      status = 1;
    } else say('A second scan of the result found nothing. Still watch it before you share it, and replace any key that was shown.');
  }

  for (const note of [...cast.warnings, ...conversionNotes(cast, format)]) say(`Note: ${note}`);
  if (command === 'svg') {
    const fps = v.fps === undefined ? undefined : Number(v.fps);
    if (fps !== undefined && !(fps >= 0.5 && fps <= 30)) throw new UsageError(`--fps needs a number from 0.5 to 30, not "${v.fps}"`);
    const r = await toSvg(cast, { fps });
    if (fps !== undefined ? r.fps < fps : r.fps < 10) say(`Note: the recording is long, so the picture changes ${r.fps} times a second at most.`);
    say(`${r.frames} pictures, ${(Buffer.byteLength(r.svg) / 1024).toFixed(0)} kB`);
    write(r.svg);
  } else if (command === 'html') {
    const root = dirname(dirname(require.resolve('asciinema-player')));
    const read = (p: string) => readFileSync(join(root, p), 'utf8');
    write(toHtml(cast, { js: read('dist/bundle/asciinema-player.min.js'), css: read('dist/bundle/asciinema-player.css'), license: read('LICENSE') }));
  } else write(serializeCast(cast, format));
  return status;
}

main(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (e: Error & { code?: string }) => {
    say(`castredact: ${e.message}`);
    if (e instanceof UsageError || e.code?.startsWith('ERR_PARSE_ARGS')) say('Run castredact --help to see the options.');
    process.exitCode = 2;
  },
);
