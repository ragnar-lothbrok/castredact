import { duration } from './format.js';
import type { Cast, CastEvent } from './types.js';

const retime = (cast: Cast, map: (t: number) => number): Cast => ({
  ...cast,
  events: cast.events.map((e) => ({ ...e, time: map(e.time) })),
});

function checkRange(from: number, to: number) {
  if (!(from >= 0) || !(to > from)) throw new RangeError('The range must start at 0 or later and end after it starts.');
}

/**
 * Shorten every pause longer than `max` seconds. Markers do not count as activity,
 * so a marker inside a long pause keeps its relative place in the shorter one.
 */
export function limitIdle(cast: Cast, max: number): Cast {
  if (!(max >= 0) || !Number.isFinite(max)) throw new RangeError('The idle limit must be 0 or more seconds.');
  const out: CastEvent[] = [];
  let oldAnchor = 0;
  let newAnchor = 0;
  let waiting: CastEvent[] = [];
  const flush = (scale: number) => {
    for (const m of waiting) out.push({ ...m, time: newAnchor + (m.time - oldAnchor) * scale });
    waiting = [];
  };
  for (const e of cast.events) {
    if (e.code === 'm') {
      waiting.push(e);
      continue;
    }
    const gap = e.time - oldAnchor;
    const kept = Math.min(gap, max);
    flush(gap > 0 ? kept / gap : 1);
    newAnchor += kept;
    oldAnchor = e.time;
    out.push({ ...e, time: newAnchor });
  }
  if (waiting.length) {
    const gap = waiting[waiting.length - 1].time - oldAnchor;
    flush(gap > max ? max / gap : 1);
  }
  return { ...cast, events: out };
}

/** Play the section from..to at `factor` times its current speed. */
export function setSpeed(cast: Cast, from: number, to: number, factor: number): Cast {
  checkRange(from, to);
  if (!(factor > 0) || !Number.isFinite(factor)) throw new RangeError('The speed must be more than 0.');
  const saved = (to - from) * (1 - 1 / factor);
  return retime(cast, (t) => (t <= from ? t : t < to ? from + (t - from) / factor : t - saved));
}

function insert(events: CastEvent[], e: CastEvent): CastEvent[] {
  let i = events.length;
  while (i > 0 && events[i - 1].time > e.time) i--;
  return [...events.slice(0, i), e, ...events.slice(i)];
}

const clamp = (cast: Cast, time: number) => Math.min(Math.max(0, time), duration(cast));

export function addMarker(cast: Cast, time: number, label = ''): Cast {
  return { ...cast, events: insert(cast.events, { time: clamp(cast, time), code: 'm', data: label }) };
}

/** Markers with the index of their event, which the functions below take. */
export function listMarkers(cast: Cast): { index: number; time: number; label: string }[] {
  return cast.events.flatMap((e, index) => (e.code === 'm' ? [{ index, time: e.time, label: String(e.data ?? '') }] : []));
}

function marker(cast: Cast, index: number): CastEvent {
  const e = cast.events[index];
  if (e?.code !== 'm') throw new RangeError('There is no marker at that position.');
  return e;
}

export function moveMarker(cast: Cast, index: number, time: number): Cast {
  const e = marker(cast, index);
  return { ...cast, events: insert(cast.events.toSpliced(index, 1), { ...e, time: clamp(cast, time) }) };
}

export function renameMarker(cast: Cast, index: number, label: string): Cast {
  return { ...cast, events: cast.events.with(index, { ...marker(cast, index), data: label }) };
}

export function removeMarker(cast: Cast, index: number): Cast {
  marker(cast, index);
  return { ...cast, events: cast.events.toSpliced(index, 1) };
}

/** Drop everything that was typed. The safest choice when a recording was made with input capture. */
export function removeInput(cast: Cast): Cast {
  return { ...cast, events: cast.events.filter((e) => e.code !== 'i') };
}
