/**
 * Timeline maths (spec §6.4, §6.8 `timeline`): frame conversion, cut mapping and word re-timing.
 *
 * Every function here works in integers. Source media times arrive as integer milliseconds,
 * project times are integer frames on a rational timebase, and nothing is ever stored as
 * floating-point seconds. That is what keeps captions locked to speech however many times the
 * user re-cuts (Milestone 0 "cut + re-time" spike).
 */
import type { Fps, KeepRange, Word } from "@vyera/schema";

/** A half-open span of frames, `[from, to)`. */
export interface FrameSpan {
  from: number;
  to: number;
}

/** A word placed on the edited timeline. `index` is its position in the source transcript. */
export interface TimelineWord extends FrameSpan {
  index: number;
  text: string;
  /** True when a cut removed part (but not all) of the word. */
  clipped: boolean;
}

function assertSafeInt(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} must be a safe integer, got ${value}`);
  }
}

/** Integer floor division for non-negative safe integers. */
function floorDiv(a: number, b: number): number {
  return (a - (a % b)) / b;
}

/** Integer ceiling division for non-negative safe integers. */
function ceilDiv(a: number, b: number): number {
  return floorDiv(a + b - 1, b);
}

/** The frame that contains source time `ms`: `floor(ms · num / (1000 · den))`. */
export function msToFrame(ms: number, fps: Fps): number {
  const [num, den] = fps;
  const scaled = ms * num;
  assertSafeInt(scaled, "ms × fps numerator");
  return floorDiv(scaled, 1000 * den);
}

/** The first frame boundary at or after `ms`: `ceil(ms · num / (1000 · den))`. */
export function msToFrameCeil(ms: number, fps: Fps): number {
  const [num, den] = fps;
  const scaled = ms * num;
  assertSafeInt(scaled, "ms × fps numerator");
  return ceilDiv(scaled, 1000 * den);
}

/** Start time of `frame` in milliseconds, rounded down. For display and export only. */
export function frameToMs(frame: number, fps: Fps): number {
  const [num, den] = fps;
  return floorDiv(frame * 1000 * den, num);
}

/** Seconds → frame, for the CLI/MCP boundary only. Rounds to the nearest frame. */
export function secondsToFrame(seconds: number, fps: Fps): number {
  const [num, den] = fps;
  return Math.round((seconds * num) / den);
}

/** Frame → seconds, for the CLI/MCP boundary only. */
export function frameToSeconds(frame: number, fps: Fps): number {
  const [num, den] = fps;
  return (frame * den) / num;
}

/**
 * Sort, validate and merge keep ranges. Adjacent or overlapping ranges are merged; empty
 * ranges are dropped. The result is the canonical form every other function expects.
 */
export function normaliseKeeps(keeps: readonly KeepRange[]): KeepRange[] {
  const sorted = keeps
    .filter((k) => k.to > k.from)
    .map((k) => {
      assertSafeInt(k.from, "keep.from");
      assertSafeInt(k.to, "keep.to");
      if (k.from < 0) throw new RangeError(`keep.from must be ≥ 0, got ${k.from}`);
      return { from: k.from, to: k.to };
    })
    .sort((a, b) => a.from - b.from);
  const out: KeepRange[] = [];
  for (const k of sorted) {
    const last = out[out.length - 1];
    if (last && k.from <= last.to) {
      last.to = Math.max(last.to, k.to);
    } else {
      out.push(k);
    }
  }
  return out;
}

/**
 * A precomputed mapping between source frames and edited-timeline frames for one cut list.
 * Lookups are O(log n) in the number of keep ranges.
 */
export class CutMap {
  readonly keeps: readonly KeepRange[];
  /** `offsets[i]` is the timeline frame at which `keeps[i]` starts. */
  readonly offsets: readonly number[];
  /** Length of the edited timeline in frames. */
  readonly duration: number;

  constructor(keeps: readonly KeepRange[]) {
    this.keeps = normaliseKeeps(keeps);
    const offsets: number[] = [];
    let t = 0;
    for (const k of this.keeps) {
      offsets.push(t);
      t += k.to - k.from;
    }
    this.offsets = offsets;
    this.duration = t;
  }

  /** Index of the last keep range whose `from` ≤ `frame`, or -1. */
  private keepIndexAtOrBefore(frame: number): number {
    let lo = 0;
    let hi = this.keeps.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const k = this.keeps[mid] as KeepRange;
      if (k.from <= frame) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found;
  }

  /** Timeline frame for a source frame, or `null` if that source frame was cut. */
  sourceToTimeline(frame: number): number | null {
    const i = this.keepIndexAtOrBefore(frame);
    if (i < 0) return null;
    const k = this.keeps[i] as KeepRange;
    if (frame >= k.to) return null;
    return (this.offsets[i] as number) + (frame - k.from);
  }

  /** Source frame shown at a timeline frame. Throws outside `[0, duration)`. */
  timelineToSource(frame: number): number {
    if (frame < 0 || frame >= this.duration) {
      throw new RangeError(`timeline frame ${frame} is outside [0, ${this.duration})`);
    }
    let lo = 0;
    let hi = this.offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.offsets[mid] as number) <= frame) lo = mid;
      else hi = mid - 1;
    }
    const k = this.keeps[lo] as KeepRange;
    return k.from + (frame - (this.offsets[lo] as number));
  }

  /**
   * Map a source span onto the timeline. Because cut material collapses, whatever survives of a
   * contiguous source span is always contiguous on the timeline. Returns `null` if all of it
   * was cut.
   */
  mapSourceSpan(span: FrameSpan): FrameSpan | null {
    if (span.to <= span.from) return null;
    // First kept frame at or after span.from.
    let i = this.keepIndexAtOrBefore(span.from);
    let startTl: number;
    if (i >= 0 && span.from < (this.keeps[i] as KeepRange).to) {
      startTl = (this.offsets[i] as number) + (span.from - (this.keeps[i] as KeepRange).from);
    } else {
      i += 1;
      const next = this.keeps[i];
      if (!next || next.from >= span.to) return null;
      startTl = this.offsets[i] as number;
    }
    // Last kept frame before span.to.
    const last = span.to - 1;
    const j = this.keepIndexAtOrBefore(last);
    const kj = this.keeps[j] as KeepRange;
    const endTl =
      last < kj.to
        ? (this.offsets[j] as number) + (last - kj.from) + 1
        : (this.offsets[j] as number) + (kj.to - kj.from);
    return { from: startTl, to: endTl };
  }
}

/**
 * Remove the timeline span `[from, to)` from a cut list, returning new keep ranges in source
 * frames. This is what `vyera_apply_cuts` does each time the user says "cut that bit".
 */
export function removeTimelineSpan(keeps: readonly KeepRange[], span: FrameSpan): KeepRange[] {
  const map = new CutMap(keeps);
  const out: KeepRange[] = [];
  map.keeps.forEach((k, i) => {
    const o = map.offsets[i] as number;
    const len = k.to - k.from;
    // Keep range i occupies timeline [o, o + len). Subtract [span.from, span.to).
    const cutFrom = Math.max(span.from, o);
    const cutTo = Math.min(span.to, o + len);
    if (cutTo <= cutFrom) {
      out.push({ from: k.from, to: k.to });
      return;
    }
    if (cutFrom > o) out.push({ from: k.from, to: k.from + (cutFrom - o) });
    if (cutTo < o + len) out.push({ from: k.from + (cutTo - o), to: k.to });
  });
  return normaliseKeeps(out);
}

/** The source frame span a word occupies: from the frame containing its start to the frame
 * boundary at or after its end, and never less than one frame. */
export function wordSourceSpan(word: Pick<Word, "start" | "end">, fps: Fps): FrameSpan {
  const from = msToFrame(word.start, fps);
  const to = Math.max(from + 1, msToFrameCeil(word.end, fps));
  return { from, to };
}

/**
 * Place transcript words on the edited timeline. Words that were cut entirely are dropped;
 * words a cut runs through are shortened and flagged `clipped`. Output is in timeline order.
 */
export function retimeWords(
  words: readonly Word[],
  keeps: readonly KeepRange[] | CutMap,
  fps: Fps,
): TimelineWord[] {
  const map = keeps instanceof CutMap ? keeps : new CutMap(keeps);
  const out: TimelineWord[] = [];
  words.forEach((w, index) => {
    const src = wordSourceSpan(w, fps);
    const tl = map.mapSourceSpan(src);
    if (!tl) return;
    out.push({
      index,
      text: w.text,
      from: tl.from,
      to: tl.to,
      clipped: tl.to - tl.from !== src.to - src.from,
    });
  });
  return out;
}
