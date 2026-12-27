export interface Pattern {
  id: string;
  label: string;
  /** Must have the d and g flags. If there is a capture group it marks the part to hide. */
  regex: RegExp;
  /**
   * True for values that are random enough to hunt for in pieces. A piece of a random token
   * is still worth hiding; a piece of an ordinary word would hit unrelated text.
   */
  random: boolean;
  accept?: (value: string, text: string, index: number) => boolean;
}

/** Stands for a backwards cursor move in reconstructed text. It never occurs in a value. */
export const REWIND = '\x01';

const placeholder = /^(?:[*•█░.xX-]+|\$.*|<.*>?|\{\{?.*|%.*%|null|none|true|false|undefined|string|required|optional)$/i;

/**
 * True for text that looks like a generated key and not like a name, a path or a hash.
 * It needs small letters, capital letters and digits, and must not be made of words.
 */
export function looksRandom(value: string): boolean {
  const v = value.replace(/=+$/, '');
  if (!/[a-z]/.test(v) || !/[A-Z]/.test(v) || (v.match(/\d/g) ?? []).length < 2) return false;
  // Names such as my_long_function_name2 or src/Core/Parser2 are words joined by separators.
  const parts = v.split(/[/_+-]/).filter((p) => p.length >= 3);
  if (parts.length > 1 && parts.every((p) => /^(?:[A-Z]?[a-z]+|[A-Z]+|\d+|[A-Z]?[a-z]+\d{1,2}|v?\d+)$/.test(p))) return false;
  // Names such as handleHttpRequest2Response are mostly runs of small letters.
  const wordy = (v.match(/[a-z]{4,}/g) ?? []).join('').length;
  if (wordy >= v.length / 2) return false;
  const counts = new Map<string, number>();
  for (const ch of v) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const n of counts.values()) entropy -= (n / v.length) * Math.log2(n / v.length);
  return entropy >= 3.8;
}

export const PATTERNS: Pattern[] = [
  {
    id: 'private-key',
    label: 'Private key',
    regex:
      /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----([\s\S]{1,20000}?)(?=-----END [A-Z0-9 ]{0,30}PRIVATE KEY)|-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----((?:\s*[A-Za-z0-9+/=]{16,})+)/dg,
    random: true,
  },
  { id: 'aws-key-id', label: 'AWS access key ID', regex: /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Za-z0-9])/dg, random: true },
  { id: 'github', label: 'GitHub token', regex: /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{22,255})/dg, random: true },
  { id: 'gitlab', label: 'GitLab token', regex: /(?<![A-Za-z0-9])gl(?:pat|dt|rt|cbt|ptt|soat)-[A-Za-z0-9_-]{20,}/dg, random: true },
  { id: 'slack', label: 'Slack token', regex: /(?<![A-Za-z0-9])(?:xox[abeoprs]|xapp)-[A-Za-z0-9-]{10,}/dg, random: true },
  { id: 'slack-hook', label: 'Slack webhook', regex: /hooks\.slack\.com\/(?:services|workflows)\/([A-Za-z0-9/_-]{20,})/dg, random: true },
  { id: 'stripe', label: 'Stripe key', regex: /(?<![A-Za-z0-9])(?:(?:sk|rk)_(?:live|test)_|whsec_)[A-Za-z0-9]{16,}/dg, random: true },
  { id: 'sk-key', label: 'API key starting with sk-', regex: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/dg, random: true },
  { id: 'google', label: 'Google key or token', regex: /(?<![A-Za-z0-9])(?:AIza[A-Za-z0-9_-]{35}|GOCSPX-[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9_-]{20,})/dg, random: true },
  { id: 'package-registry', label: 'npm or PyPI token', regex: /(?<![A-Za-z0-9])(?:npm_[A-Za-z0-9]{36}|pypi-[A-Za-z0-9_-]{20,})/dg, random: true },
  {
    id: 'other-token',
    label: 'Service token',
    regex:
      /(?<![A-Za-z0-9])(?:hf_[A-Za-z0-9]{30,}|dckr_pat_[A-Za-z0-9_-]{20,}|do[opr]_v1_[a-f0-9]{64}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}|\d{8,10}:AA[A-Za-z0-9_-]{33})/dg,
    random: true,
  },
  { id: 'jwt', label: 'JSON Web Token', regex: /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/dg, random: true },
  { id: 'auth-header', label: 'Authorization header', regex: /\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token|digest)\s+([^\s"'\x01]{6,})/dgi, random: true, accept: (v) => !placeholder.test(v) },
  { id: 'url-password', label: 'Password in a URL', regex: /[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'\x01]{0,100}:([^\s/@"'\x01]{1,200})@/dgi, random: false, accept: (v) => !placeholder.test(v) },
  {
    id: 'assignment',
    label: 'Password or key setting',
    regex:
      /(?!tokeniz|\w{1,20}-stdin)(?:pass(?:word|wd|phrase)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key|auth[_-]?key|credentials?)[A-Za-z0-9_-]{0,20}["']?(?:[ \t]{0,3}[:=][ \t]{0,3}|(?<=--[a-z-]{0,40})[ \t])["']?([^\s"'`,;\x01]{4,500})/dgi,
    random: false,
    accept: (v, text, i) =>
      !placeholder.test(v) &&
      !/^(?:https?:\/\/|\/|\.\/|--|==?|\()/.test(v) &&
      // Code such as getToken() or os.environ["X"], and counts such as max_tokens=4096.
      !/^(?:[\w.]+\(|os\.environ|process\.env)/.test(v) &&
      !(/^\d+$/.test(v) && /tokens["']?\s*[:=]\s*["']?$/i.test(text.slice(Math.max(0, i - 40), i))),
  },
  {
    id: 'email',
    label: 'Email address',
    regex: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9_][A-Za-z0-9._%+-]{0,63}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![A-Za-z0-9])/dg,
    random: false,
    // "git@host" is a login name, and "user:password@host" is found by the URL rule.
    accept: (v, text, i) => !v.startsWith('git@') && !/:\/\/[^\s@/]*:[^\s@/]*$/.test(text.slice(Math.max(0, i - 120), i)),
  },
  {
    // Off unless asked for, because it also matches build ids and other harmless values.
    id: 'random-string',
    label: 'Long random-looking text',
    regex: /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{20,}={0,2}(?![A-Za-z0-9+/_=-])/dg,
    random: true,
    accept: looksRandom,
  },
];

/** Kinds that are only looked for when the scan options ask for them. */
export const OPTIONAL_KINDS = ['random-string'];

/** Every kind of finding, for settings and the --skip option. */
export const KINDS: { id: string; label: string }[] = [
  ...PATTERNS.map(({ id, label }) => ({ id, label })),
  { id: 'hidden-prompt', label: 'Typed at a password prompt' },
  { id: 'env', label: 'Environment variable with a secret name' },
  { id: 'clipboard', label: 'Text sent to the clipboard' },
];

/** Environment variables whose whole value is hidden because of their name. */
export const SECRET_NAME = /pass(?:word|wd|phrase)?|secret|token|api_?key|access_?key|private_?key|credential|auth_?key/i;

/** A prompt after which typed input is probably hidden. */
export const SECRET_PROMPT = /(?:password|passphrase|passcode|secret|token|\bpin\b|otp|verification code|api key)[^\n\x01]{0,80}[:?>]\s*$/i;
