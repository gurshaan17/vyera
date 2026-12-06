import { describe, expect, it } from "vitest";
import { applyWordFixes, buildCaptions, type SceneWord } from "./words.js";

const w = (text: string, from: number, to: number, index = 0, emphasis = 0): SceneWord => ({
  text,
  from,
  to,
  index,
  clipped: false,
  emphasis,
});

describe("applyWordFixes", () => {
  const words = [
    w("Welcome", 0, 10, 0),
    w("to", 10, 14, 1),
    w("Vira", 14, 24, 2, 2),
    w("edits.", 24, 40, 3),
  ];

  it("fixes a single word, keeping punctuation and emphasis", () => {
    const out = applyWordFixes(words, { "vira edits": "Vyera" });
    expect(out.map((x) => x.text)).toEqual(["Welcome", "to", "Vyera."]);
    expect(out[2]).toMatchObject({ from: 14, to: 40, index: 2, emphasis: 2 });
  });

  it("splits one word into several, sharing its time by length", () => {
    const out = applyWordFixes([w("gonna,", 0, 20, 5)], { gonna: "going to" });
    expect(out).toEqual([
      { text: "going", from: 0, to: 14, index: 5, clipped: false, emphasis: 0 },
      { text: "to,", from: 14, to: 20, index: 5, clipped: false, emphasis: 0 },
    ]);
  });

  it("ignores case, prefers longer phrases, and deletes with an empty fix", () => {
    const out = applyWordFixes(words, { VIRA: "Vera", "vira edits": "Vyera edits", welcome: "" });
    expect(out.map((x) => x.text)).toEqual(["to", "Vyera", "edits."]);
    // Time is shared, never overlapping, and covers the matched span.
    expect(out[1]?.from).toBe(14);
    expect(out[2]?.to).toBe(40);
    expect(out[1]?.to).toBe(out[2]?.from);
  });

  it("leaves words alone without fixes", () => {
    expect(applyWordFixes(words, {})).toEqual(words);
  });
});

describe("buildCaptions", () => {
  const fps: [number, number] = [30, 1];
  it("breaks on length, punctuation and pauses, and holds lines briefly", () => {
    const words = [
      w("one", 0, 5),
      w("two", 5, 10),
      w("three", 10, 15),
      w("four.", 15, 20),
      w("five", 21, 25),
      w("six", 60, 65), // a 35-frame pause (> 400 ms) before this
    ];
    const lines = buildCaptions(words, { maxWordsPerLine: 3, fps });
    expect(lines.map((l) => l.words.map((x) => x.text).join(" "))).toEqual([
      "one two three",
      "four.",
      "five",
      "six",
    ]);
    // Up until the next line starts, or 300 ms (9 frames) after the last word.
    expect(lines.map((l) => [l.from, l.to])).toEqual([
      [0, 15],
      [15, 21],
      [21, 34],
      [60, 74],
    ]);
  });

  it("returns nothing for no words", () => {
    expect(buildCaptions([], { maxWordsPerLine: 3, fps })).toEqual([]);
  });
});
