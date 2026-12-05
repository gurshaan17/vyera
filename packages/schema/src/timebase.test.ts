import { describe, expect, it } from "vitest";
import { Cuts, Fps, KeepRange, Word } from "./timebase.js";

describe("timebase schema", () => {
  it("accepts rational frame rates", () => {
    expect(Fps.parse([30000, 1001])).toEqual([30000, 1001]);
    expect(() => Fps.parse([29.97, 1])).toThrow();
    expect(() => Fps.parse([30, 0])).toThrow();
  });

  it("requires keep ranges to contain at least one frame", () => {
    expect(KeepRange.safeParse({ from: 12, to: 204 }).success).toBe(true);
    expect(KeepRange.safeParse({ from: 12, to: 12 }).success).toBe(false);
    expect(KeepRange.safeParse({ from: 1.5, to: 12 }).success).toBe(false);
  });

  it("requires cuts to be sorted and non-overlapping", () => {
    expect(
      Cuts.safeParse([
        { from: 12, to: 204 },
        { from: 204, to: 300 },
      ]).success,
    ).toBe(true);
    expect(
      Cuts.safeParse([
        { from: 12, to: 204 },
        { from: 200, to: 300 },
      ]).success,
    ).toBe(false);
  });

  it("stores words in integer milliseconds", () => {
    expect(Word.safeParse({ text: "hi", start: 10, end: 250 }).success).toBe(true);
    expect(Word.safeParse({ text: "hi", start: 10.5, end: 250 }).success).toBe(false);
    expect(Word.safeParse({ text: "hi", start: 300, end: 250 }).success).toBe(false);
  });
});
