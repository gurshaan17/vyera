import type { Word } from "@vyera/schema";
import { describe, expect, it } from "vitest";
import { SCENE_VERSION, type Scene } from "../compose/scene.js";
import { formatTranscript } from "./transcript.js";

const source: Word[] = [
  { text: "So", start: 0, end: 200 },
  { text: "um", start: 300, end: 700 },
  { text: "Chicago", start: 800, end: 1300 },
  { text: "matters.", start: 1400, end: 1900 },
  { text: "Next", start: 2000, end: 2300 },
];

// "um" (word 1) was cut, "Chicago" (word 2) is emphasised; the edit starts with "So".
const scene = {
  scene: SCENE_VERSION,
  fps: [30, 1],
  frames: 48,
  source: { frames: 60 },
  words: [
    { index: 0, text: "So", from: 0, to: 6, clipped: false, emphasis: 0 },
    { index: 2, text: "Chicago", from: 9, to: 24, clipped: false, emphasis: 1 },
    { index: 3, text: "matters.", from: 27, to: 42, clipped: false, emphasis: 0 },
    { index: 4, text: "Nest", from: 42, to: 48, clipped: false, emphasis: 0 },
  ],
} as unknown as Scene;

describe("formatTranscript", () => {
  it("shows indices, emphasis, cuts, edit times and source frames, a phrase a line", () => {
    expect(formatTranscript(scene, source).split("\n")).toEqual([
      "fps 30/1 · source 60 frames (2.0s) · edit 48 frames (1.6s)",
      "*n* emphasised, ~n~ cut; [edit time · source frames]",
      "[0.0s · f0–f6] 0:So",
      "[cut · f9–f21] ~1:um~",
      "[0.3s · f24–f57] *2:Chicago* 3:matters.",
      // Words show as fixed (`Nest`), the index is the source's.
      "[1.4s · f60–f69] 4:Nest",
    ]);
  });

  it("filters by edit time, leaving cut words out", () => {
    const lines = formatTranscript(scene, source, { from: 1 }).split("\n").slice(2);
    expect(lines).toEqual(["[1.4s · f60–f69] 4:Nest"]);
  });

  it("says when there is no transcript", () => {
    expect(formatTranscript(scene, null)).toMatch(/no transcript/);
  });
});
