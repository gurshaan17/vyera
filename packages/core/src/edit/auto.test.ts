import type { Fps, Word } from "@vyera/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { bundledSkillsDir, discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { autoCuts, DEFAULT_RECIPE, pickEmphasis, placeCamera, resolveRecipe } from "./auto.js";

const fps: Fps = [30, 1];
/** Words from `[text, startMs, endMs]`. */
const words = (...w: [string, number, number][]): Word[] =>
  w.map(([text, start, end]) => ({ text, start, end }));

describe("autoCuts", () => {
  const cuts = { ...DEFAULT_RECIPE.cuts, leadMs: 100, tailMs: 100 };

  it("keeps runs of speech and drops the long pauses between them", () => {
    const w = words(["Hello", 1000, 1400], ["there", 1500, 1900], ["friend", 4000, 4500]);
    // 1000−100 = 900 ms → frame 27; 1900+100 = 2000 ms → frame 60.
    expect(autoCuts(w, null, 300, fps, cuts)).toEqual([
      { from: 27, to: 60 },
      { from: 117, to: 138 },
    ]);
  });

  it("keeps the sound of the last word past its transcribed end", () => {
    const w = words(["Hello", 1000, 1400]);
    const speech = [{ start: 980, end: 1750 }];
    // 1750 + 30 = 1780 ms → frame 53.4, rounded up to 54.
    expect(autoCuts(w, speech, 300, fps, cuts)).toEqual([{ from: 27, to: 54 }]);
  });

  it("cuts filler words out of the middle of a sentence", () => {
    const w = words(["So", 1000, 1200], ["um", 1300, 1900], ["yes", 2000, 2300]);
    const keeps = autoCuts(w, null, 300, fps, cuts);
    expect(keeps).toHaveLength(2);
    // Nothing kept covers the middle of the "um".
    expect(keeps.some((k) => k.from <= 48 && k.to > 48)).toBe(false);
  });

  it("never starts before 0 or ends after the clip", () => {
    const w = words(["Hi", 20, 300], ["end", 9800, 9990]);
    const keeps = autoCuts(w, null, 300, fps, cuts);
    expect(keeps[0]?.from).toBe(0);
    expect(keeps.at(-1)?.to).toBe(300);
  });

  it("keeps everything when there is no speech, or cuts are off", () => {
    expect(autoCuts([], null, 300, fps, cuts)).toEqual([]);
    expect(autoCuts(words(["Hi", 0, 100]), null, 300, fps, { ...cuts, enabled: false })).toEqual(
      [],
    );
  });
});

describe("pickEmphasis", () => {
  const on = { enabled: true, minGapMs: 2000, hookMs: 2000 };
  const all = [{ from: 0, to: 900 }];

  it("picks content words, never stopwords or the same word twice", () => {
    const w = words(
      ["I", 0, 200],
      ["love", 300, 600],
      ["Chicago,", 700, 1300],
      ["the", 3000, 3200],
      ["really", 3300, 3700],
      ["Chicago", 3800, 4300],
      ["winters.", 4400, 5000],
    );
    const picked = pickEmphasis(w, all, 900, fps, on);
    expect(picked.map((p) => p.text)).toEqual(["chicago", "winters"]);
    expect(picked[0]).toMatchObject({ word: 2, at: 21, strength: 1, origin: "skill" });
  });

  it("keeps picks apart on the edited timeline", () => {
    const w = words(
      ["mountains", 0, 500],
      ["rivers", 600, 1000],
      ["oceans", 1100, 1500],
      ["forests", 5000, 5500],
    );
    const picked = pickEmphasis(w, all, 900, fps, on);
    expect(picked.map((p) => p.text)).toEqual(["mountains", "forests"]);
  });

  it("skips words that were cut and measures gaps after the cuts", () => {
    const w = words(["mountains", 0, 500], ["rivers", 5000, 5500], ["oceans", 6000, 6500]);
    // Keep 0–1 s and 5.9–7 s: "rivers" is cut, and "oceans" lands ~1.1 s after "mountains".
    const keeps = [
      { from: 0, to: 30 },
      { from: 177, to: 210 },
    ];
    const picked = pickEmphasis(w, keeps, 900, fps, { ...on, minGapMs: 1000 });
    expect(picked.map((p) => [p.text, p.at])).toEqual([
      ["mountains", 0],
      ["oceans", 33],
    ]);
  });

  it("does nothing when the recipe leaves emphasis off", () => {
    expect(pickEmphasis(words(["Chicago", 0, 500]), all, 900, fps)).toEqual([]);
  });
});

describe("placeCamera", () => {
  it("moves on every n-th emphasis, never too close together", () => {
    const emphasis = [0, 30, 60, 90, 120, 150, 300].map((at) => ({ at }));
    const camera = { move: "push-in" as const, amount: 1.1, every: 2, minGapMs: 3000 };
    // Every 2nd: 0, 60, 120, 300 → 60 and 120 are under 3 s after the last move.
    expect(placeCamera(emphasis, fps, camera).map((c) => c.at)).toEqual([0, 120, 300]);
    expect(placeCamera(emphasis, fps, null)).toEqual([]);
  });
});

const bundled = bundledSkillsDir();
describe.runIf(bundled)("resolveRecipe", () => {
  let registry: SkillRegistry;
  beforeAll(async () => {
    registry = await discoverSkills([{ dir: bundled as string, source: "bundled" }]);
  });

  it("merges backdrop's recipe over base's", () => {
    const base = resolveRecipe("base", registry);
    expect(base.emphasis.enabled).toBe(false);
    expect(base.camera).toBeNull();
    const backdrop = resolveRecipe("backdrop", registry);
    expect(backdrop.cuts).toEqual(base.cuts);
    expect(backdrop.emphasis).toEqual({ enabled: true, minGapMs: 2000, hookMs: 2000 });
    expect(backdrop.camera).toEqual({ move: "push-in", amount: 1.1, every: 3, minGapMs: 3000 });
    expect(backdrop.layers.map((l) => l.component)).toEqual(["backdrop/word"]);
  });
});
