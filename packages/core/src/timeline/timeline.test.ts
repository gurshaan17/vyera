import type { Fps, KeepRange, Word } from "@vyera/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CutMap,
  msToFrame,
  msToFrameCeil,
  normaliseKeeps,
  removeTimelineSpan,
  retimeWords,
  wordSourceSpan,
} from "./index.js";

const RATES: Fps[] = [
  [30, 1],
  [25, 1],
  [60, 1],
  [24000, 1001],
  [30000, 1001],
];

/**
 * The oracle: a plain boolean per source frame. Slow and obviously correct, so the fast
 * binary-search implementation is checked against it after every cut.
 */
class Oracle {
  readonly kept: boolean[];
  constructor(sourceFrames: number) {
    this.kept = new Array(sourceFrames).fill(true);
  }
  get duration(): number {
    return this.kept.filter(Boolean).length;
  }
  /** Remove timeline frames [from, to). */
  cut(from: number, to: number): void {
    let t = 0;
    for (let f = 0; f < this.kept.length; f++) {
      if (!this.kept[f]) continue;
      if (t >= from && t < to) this.kept[f] = false;
      t++;
    }
  }
  timelineOf(frame: number): number | null {
    if (!this.kept[frame]) return null;
    let t = 0;
    for (let f = 0; f < frame; f++) if (this.kept[f]) t++;
    return t;
  }
  span(from: number, to: number): { from: number; to: number } | null {
    let first: number | null = null;
    let last: number | null = null;
    for (let f = from; f < to && f < this.kept.length; f++) {
      const t = this.timelineOf(f);
      if (t === null) continue;
      if (first === null) first = t;
      last = t;
    }
    return first === null || last === null ? null : { from: first, to: last + 1 };
  }
}

/** A 30-second take: words with gaps, in integer milliseconds. */
const wordsArb = fc
  .array(fc.tuple(fc.integer({ min: 0, max: 400 }), fc.integer({ min: 40, max: 900 })), {
    minLength: 5,
    maxLength: 80,
  })
  .map((pairs) => {
    const words: Word[] = [];
    let t = 0;
    pairs.forEach(([gap, len], i) => {
      const start = t + gap;
      const end = start + len;
      if (end > 30_000) return;
      words.push({ text: `w${i}`, start, end });
      t = end;
    });
    return words;
  });

/** Twenty cuts, each given as fractions of the then-current timeline so they always land. */
const cutsArb = fc.array(
  fc.tuple(
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 0.2, noNaN: true }),
  ),
  { minLength: 20, maxLength: 20 },
);

describe("frame conversion", () => {
  it("is exact on rational rates", () => {
    // 1001 ms at 30000/1001 fps is exactly 30 frames.
    expect(msToFrame(1001, [30000, 1001])).toBe(30);
    expect(msToFrameCeil(1001, [30000, 1001])).toBe(30);
    expect(msToFrame(1000, [30000, 1001])).toBe(29);
    expect(msToFrameCeil(1000, [30000, 1001])).toBe(30);
  });

  it("gives every word at least one frame", () => {
    expect(wordSourceSpan({ start: 1000, end: 1000 }, [30, 1])).toEqual({ from: 30, to: 31 });
  });
});

describe("cut map", () => {
  it("normalises unsorted, adjacent and overlapping ranges", () => {
    expect(
      normaliseKeeps([
        { from: 50, to: 60 },
        { from: 0, to: 10 },
        { from: 10, to: 20 },
        { from: 55, to: 70 },
      ]),
    ).toEqual([
      { from: 0, to: 20 },
      { from: 50, to: 70 },
    ]);
  });

  it("maps the spec example", () => {
    const map = new CutMap([
      { from: 12, to: 204 },
      { from: 237, to: 426 },
    ]);
    expect(map.duration).toBe(192 + 189);
    expect(map.sourceToTimeline(12)).toBe(0);
    expect(map.sourceToTimeline(203)).toBe(191);
    expect(map.sourceToTimeline(204)).toBeNull();
    expect(map.sourceToTimeline(237)).toBe(192);
    expect(map.timelineToSource(192)).toBe(237);
    expect(map.mapSourceSpan({ from: 200, to: 240 })).toEqual({ from: 188, to: 195 });
    expect(map.mapSourceSpan({ from: 205, to: 230 })).toBeNull();
  });

  it("round-trips source → timeline → source", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ from: fc.nat(2000), len: fc.integer({ min: 1, max: 200 }) })),
        fc.nat(2200),
        (ranges, frame) => {
          const map = new CutMap(ranges.map((r) => ({ from: r.from, to: r.from + r.len })));
          const t = map.sourceToTimeline(frame);
          if (t !== null) expect(map.timelineToSource(t)).toBe(frame);
        },
      ),
    );
  });
});

describe("cut + re-time (Milestone 0 spike)", () => {
  for (const fps of RATES) {
    it(`has zero caption drift after 20 random cuts at ${fps[0]}/${fps[1]} fps`, () => {
      fc.assert(
        fc.property(wordsArb, cutsArb, (words, cuts) => {
          const sourceFrames = msToFrameCeil(30_000, fps) + 1;
          const oracle = new Oracle(sourceFrames);
          let keeps: KeepRange[] = [{ from: 0, to: sourceFrames }];

          for (const [at, size] of cuts) {
            const duration = new CutMap(keeps).duration;
            if (duration === 0) break;
            const from = Math.floor(at * duration);
            const to = Math.min(duration, from + Math.max(1, Math.floor(size * duration)));
            keeps = removeTimelineSpan(keeps, { from, to });
            oracle.cut(from, to);

            const map = new CutMap(keeps);
            expect(map.duration).toBe(oracle.duration);

            // Every surviving word sits exactly where the oracle says: zero drift.
            const retimed = retimeWords(words, map, fps);
            const expected = words.flatMap((w, index) => {
              const src = wordSourceSpan(w, fps);
              const span = oracle.span(src.from, src.to);
              return span ? [{ index, ...span }] : [];
            });
            expect(retimed.map(({ index, from, to }) => ({ index, from, to }))).toEqual(expected);

            // Words that no cut touched keep their exact length, and order is preserved.
            for (let i = 0; i < retimed.length; i++) {
              const r = retimed[i] as (typeof retimed)[number];
              const src = wordSourceSpan(words[r.index] as Word, fps);
              if (!r.clipped) expect(r.to - r.from).toBe(src.to - src.from);
              if (i > 0) expect(r.from).toBeGreaterThanOrEqual((retimed[i - 1] as typeof r).from);
            }
          }
        }),
        { numRuns: 60 },
      );
    });
  }
});
