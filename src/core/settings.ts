import { KINDS } from './patterns.js';
import type { ScanOptions } from './scan.js';

/** The name the command line tool looks for in the folder it is run from. */
export const SETTINGS_FILE = 'castredact.json';

/** What a team wants found and not found, kept in one file next to its recordings. */
export interface Settings {
  /** Extra words or phrases to hide, such as a customer or host name. */
  words: string[];
  /** Kinds of secret to leave alone. */
  skip: string[];
  /** Values that were checked and are not secrets. */
  allow: string[];
  /** Also flag long random-looking text. */
  random: boolean;
}

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

export const emptySettings = (): Settings => ({ words: [], skip: [], allow: [], random: false });

const tidy = (list: string[]) => [...new Set(list.map((s) => s.trim()).filter(Boolean))];

/** Read a settings file. Anything it does not understand is an error, so a typing mistake cannot switch a check off unnoticed. */
export function parseSettings(text: string): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new SettingsError('The settings file is not valid JSON.');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SettingsError('The settings file must hold one JSON object.');
  const settings = emptySettings();
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'random') {
      if (typeof value !== 'boolean') throw new SettingsError('"random" must be true or false.');
      settings.random = value;
    } else if (key === 'words' || key === 'skip' || key === 'allow') {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new SettingsError(`"${key}" must be a list of texts.`);
      settings[key] = tidy(value);
    } else {
      throw new SettingsError(`The settings file has an unknown entry "${key}". Known entries are words, skip, allow and random.`);
    }
  }
  const unknown = settings.skip.find((id) => !KINDS.some((k) => k.id === id));
  if (unknown) throw new SettingsError(`"skip" names an unknown kind "${unknown}".`);
  return settings;
}

export function serializeSettings(settings: Settings): string {
  const { words, skip, allow, random } = settings;
  return JSON.stringify({ words: tidy(words), skip: tidy(skip), allow: tidy(allow), random }, null, 2) + '\n';
}

/** Put two sets of settings together, for example a file and the options given on the command line. */
export function mergeSettings(a: Settings, b: Partial<Settings>): Settings {
  return {
    words: tidy([...a.words, ...(b.words ?? [])]),
    skip: tidy([...a.skip, ...(b.skip ?? [])]),
    allow: tidy([...a.allow, ...(b.allow ?? [])]),
    random: a.random || Boolean(b.random),
  };
}

export const toScanOptions = ({ words, skip, allow, random }: Settings): ScanOptions => ({ words, skip, allow, random });

/**
 * Turn text that was selected on the screen into a word to hide.
 * Returns the reason when it cannot be used.
 */
export function wordFromSelection(selection: string): { word: string } | { problem: string } {
  const lines = selection.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { problem: 'Select some text in the preview first.' };
  if (lines.length > 1) return { problem: 'Select text on one line only.' };
  const word = lines[0].replace(/\s+/g, ' ');
  if (word.length < 2) return { problem: 'Select at least two characters.' };
  if (word.length > 200) return { problem: 'That is too long. Select 200 characters or fewer.' };
  if (/^[*•█░\s]+$/.test(word)) return { problem: 'That text is already hidden.' };
  return { word };
}
