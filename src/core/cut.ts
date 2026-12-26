import { duration } from './format.js';
import { unfinishedSequence } from './parser.js';
import { Screen } from './screen.js';
import type { Cast, CastEvent } from './types.js';

export type CutMode = 'auto' | 'snapshot' | 'replay';

export interface CutResult {
  cast: Cast;
  /**
   * trim: the end was removed, so nothing had to be kept.
   * none: the removed part had no output.
   * snapshot: one event now draws the screen as it was at the end of the cut.
   * replay: the removed output is still in the file and plays in an instant.
   */
  method: 'trim' | 'none' | 'snapshot' | 'replay';
  /** False when a forced snapshot does not give exactly the same screens. */
  exact: boolean;
}

/**
 * Remove the events with from <= time < to and close the gap.
 *
 * Output before a cut decides what later output looks like, so it cannot simply be dropped.
 * "auto" puts a snapshot of the screen at the cut and checks it by playing both versions to
 * the end. If any screen differs it keeps the removed output and plays it in an instant.
 *
 * A cut that reaches the end of the recording removes everything from `from` on.
 */
export async function cut(cast: Cast, from: number, to: number, mode: CutMode = 'auto'): Promise<CutResult> {
  if (!(from >= 0) || !(to > from)) throw new RangeError('The range must start at 0 or later and end after it starts.');
  if (from > duration(cast)) return { cast, method: 'none', exact: true };
  const before = cast.events.filter((e) => e.time < from);
  const removed = cast.events.filter((e) => e.time >= from && e.time < to);
  const after = cast.events.filter((e) => e.time >= to);

  if (to >= duration(cast)) {
    const exit = cast.events.filter((e) => e.code === 'x').map((e) => ({ ...e, time: from }));
    return { cast: { ...cast, events: [...before, ...exit] }, method: 'trim', exact: true };
  }

  const shifted = after.map((e) => ({ ...e, time: Math.max(from, e.time - (to - from)) }));
  const join = (bridge: CastEvent[]): Cast => ({ ...cast, events: [...before, ...bridge, ...shifted] });
  const visible = removed.filter((e) => e.code === 'o' || e.code === 'r');
  if (!visible.length) return { cast: join([]), method: 'none', exact: true };

  if (mode !== 'replay') {
    const original = new Screen(cast);
    await original.play(before);
    const size = `${original.cols}x${original.rows}`;
    await original.play(removed);
    const newSize = `${original.cols}x${original.rows}`;
    const bridge: CastEvent[] = [];
    if (newSize !== size) bridge.push({ time: from, code: 'r', data: newSize });
    const output = [...before, ...removed].filter((e) => e.code === 'o').map((e) => e.data as string);
    bridge.push({ time: from, code: 'o', data: original.snapshot() + unfinishedSequence(output) });
    const result = join(bridge);
    const exact = await sameFromHere(original, cast, [...before, ...bridge], after);
    original.dispose();
    if (exact || mode === 'snapshot') return { cast: result, method: 'snapshot', exact };
  }

  const bridge: CastEvent[] = [];
  for (const e of visible) {
    const last = bridge.at(-1);
    if (e.code === 'o' && last?.code === 'o') last.data = (last.data as string) + (e.data as string);
    else bridge.push({ ...e, time: from });
  }
  return { cast: join(bridge), method: 'replay', exact: true };
}

/** Play the rest of the recording on both screens and compare them along the way. */
async function sameFromHere(original: Screen, cast: Cast, start: CastEvent[], rest: CastEvent[]): Promise<boolean> {
  const edited = new Screen(cast);
  try {
    await edited.play(start);
    if (original.fingerprint() !== edited.fingerprint()) return false;
    const step = Math.max(1, Math.ceil(rest.length / 100));
    for (let i = 0; i < rest.length; i += step) {
      const part = rest.slice(i, i + step);
      await original.play(part);
      await edited.play(part);
      if (original.fingerprint() !== edited.fingerprint()) return false;
    }
    return true;
  } finally {
    edited.dispose();
  }
}

/** Keep only the part between start and end. */
export async function trim(cast: Cast, start: number, end = Infinity, mode: CutMode = 'auto'): Promise<CutResult> {
  let result: CutResult = { cast, method: 'none', exact: true };
  if (end < duration(cast)) result = await cut(cast, end, Infinity, mode);
  if (start > 0) result = await cut(result.cast, 0, start, mode);
  return result;
}
