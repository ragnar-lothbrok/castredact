export type CastVersion = 2 | 3;

export interface Theme {
  fg: string;
  bg: string;
  palette: string;
}

/** Header fields in one shape, whatever version the file used. */
export interface CastHeader {
  cols: number;
  rows: number;
  termType?: string;
  termVersion?: string;
  theme?: Theme;
  timestamp?: number;
  idleTimeLimit?: number;
  command?: string;
  title?: string;
  env?: Record<string, string>;
  tags?: string[];
  /** Fields castredact does not know. They are written back unchanged. */
  extra: Record<string, unknown>;
}

export interface CastEvent {
  /** Seconds since the start of the recording, in both versions. */
  time: number;
  /** "o" output, "i" input, "m" marker, "r" resize, "x" exit, or anything newer. */
  code: string;
  data: unknown;
}

/** Edits never change a Cast in place. They return a new one. */
export interface Cast {
  version: CastVersion;
  header: CastHeader;
  events: CastEvent[];
  warnings: string[];
}
