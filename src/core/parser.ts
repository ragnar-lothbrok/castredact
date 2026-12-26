/**
 * A small parser for terminal output. It keeps its state between calls, because
 * an escape sequence can be split over several recorded events.
 */
export interface ParserHandler<Ref> {
  print(char: string, ref: Ref): void;
  control(code: number, ref: Ref): void;
  esc(intermediates: string, final: string): void;
  csi(prefix: string, params: number[], intermediates: string, final: string): void;
  /** Text carried by OSC, DCS, APC, PM and SOS sequences, such as window titles and links. */
  text(chars: { char: string; ref: Ref }[]): void;
}

type State = 'ground' | 'esc' | 'csi' | 'osc' | 'string';

export class EscapeParser<Ref> {
  private state: State = 'ground';
  private params = '';
  private inter = '';
  private chars: { char: string; ref: Ref }[] = [];
  private escInText = false;
  /** Raw text of a sequence that has started but not finished. */
  pending = '';

  constructor(private readonly handler: ParserHandler<Ref>) {}

  push(char: string, ref: Ref) {
    const c = char.codePointAt(0)!;
    if (this.state !== 'ground') this.pending += char;

    if (this.state === 'osc' || this.state === 'string') {
      if (this.escInText) {
        this.escInText = false;
        this.endText();
        if (char === '\\') return this.reset();
        this.begin();
        this.pending += char;
        // Falls through: this character belongs to a new escape sequence.
      } else if (c === 0x1b) {
        this.escInText = true;
        return;
      } else if (c === 0x9c || (c === 0x07 && this.state === 'osc')) {
        this.endText();
        return this.reset();
      } else if (c === 0x18 || c === 0x1a) {
        this.endText();
        return this.reset();
      } else {
        this.chars.push({ char, ref });
        return;
      }
    }

    if (c === 0x1b) return this.begin();
    if (c === 0x18 || c === 0x1a) return this.reset();
    if (c === 0x9b) return this.enter('csi', char);
    if (c === 0x9d) return this.enter('osc', char);
    if (c === 0x90 || c === 0x98 || c === 0x9e || c === 0x9f) return this.enter('string', char);
    if (c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0)) return this.handler.control(c, ref);

    switch (this.state) {
      case 'ground':
        return this.handler.print(char, ref);
      case 'esc':
        if (c >= 0x20 && c <= 0x2f) {
          this.inter += char;
        } else if (!this.inter && char === '[') {
          this.state = 'csi';
        } else if (!this.inter && char === ']') {
          this.state = 'osc';
        } else if (!this.inter && 'PX^_'.includes(char)) {
          this.state = 'string';
        } else {
          const inter = this.inter;
          this.reset();
          this.handler.esc(inter, char);
        }
        return;
      case 'csi':
        if (c >= 0x30 && c <= 0x3f) {
          this.params += char;
        } else if (c <= 0x2f) {
          this.inter += char;
        } else {
          const prefix = /^[<=>?]*/.exec(this.params)![0];
          const params = this.params.slice(prefix.length).split(';').map((p) => parseInt(p, 10) || 0);
          const inter = this.inter;
          this.reset();
          if (c <= 0x7e) this.handler.csi(prefix, params, inter, char);
        }
        return;
    }
  }

  /** Hand over text from a sequence that never finished. */
  finish() {
    if (this.state === 'osc' || this.state === 'string') this.endText();
  }

  private begin() {
    this.enter('esc', '\x1b');
  }
  private enter(state: State, char: string) {
    this.reset();
    this.state = state;
    this.pending = char;
  }
  private endText() {
    if (this.chars.length) this.handler.text(this.chars);
    this.chars = [];
  }
  private reset() {
    this.state = 'ground';
    this.params = this.inter = this.pending = '';
    this.chars = [];
    this.escInText = false;
  }
}

/** The unfinished escape sequence at the end of some output, or an empty string. */
export function unfinishedSequence(output: Iterable<string>): string {
  const nothing = () => {};
  const p = new EscapeParser<null>({ print: nothing, control: nothing, esc: nothing, csi: nothing, text: nothing });
  for (const chunk of output) for (const ch of chunk) p.push(ch, null);
  return p.pending;
}

const WIDE =
  /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const ZERO = /[\p{Mn}\p{Me}\u200b-\u200f\u2060\ufe00-\ufe0f\ufeff]/u;

/** Number of terminal columns a character takes. */
export function charWidth(char: string): 0 | 1 | 2 {
  const c = char.codePointAt(0)!;
  if (c < 0x300) return c < 0x20 || (c >= 0x7f && c < 0xa0) ? 0 : 1;
  return ZERO.test(char) ? 0 : WIDE.test(char) ? 2 : 1;
}
