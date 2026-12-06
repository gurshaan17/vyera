import path from "node:path";
import { type ProjectInput, parseProject, type Word } from "@vyera/schema";
import { describe, expect, it } from "vitest";
import type { ResolvedTheme } from "../skills/themes.js";
import { ComposeError, compose } from "./compose.js";

const theme: ResolvedTheme = {
  ref: "backdrop/ink",
  chain: ["base/plain", "backdrop/ink"],
  theme: {
    palette: { accent: "#FF7A00" },
    motion: { "push-in": { duration: 20 } },
    sfx: { impact: { asset: "asset:backdrop/assets/impact.wav", gain: -6 } },
    music: { calm: [{ asset: "asset:base/assets/calm.mp3", gain: -18 }] },
  },
};

const project = (over: Partial<ProjectInput> = {}) =>
  parseProject({
    vyera: "0.2",
    timebase: { fps: [30, 1] },
    source: { path: "../take.mov", sha256: "a".repeat(64), kind: "talking-head" },
    output: { size: [1080, 1920], platform: "generic-vertical", loudness: -14 },
    look: { skill: { name: "backdrop", version: "0.1.0" }, theme: "backdrop/ink" },
    ...over,
  });

// Four words, one per second of a 10 s clip (300 frames at 30 fps).
const words: Word[] = [
  { text: "Most", start: 0, end: 500 },
  { text: "people", start: 1000, end: 1500 },
  { text: "never", start: 2000, end: 2500 },
  { text: "edit.", start: 3000, end: 3500 },
];
const base = {
  theme,
  media: "/m/mezzanine.mov",
  sourceFrames: 300,
  sourceSize: [1080, 1920] as [number, number],
  words,
};

describe("compose", () => {
  it("uses the whole clip when there are no cuts, and adds captions", () => {
    const s = compose({ ...base, project: project() });
    expect(s).toMatchObject({
      frames: 300,
      size: [1080, 1920],
      themeRef: "backdrop/ink",
      needsMatte: false,
    });
    expect(s.source).toEqual({
      file: "/m/mezzanine.mov",
      frames: 300,
      size: [1080, 1920],
      matte: null,
      keeps: [{ from: 0, to: 300 }],
    });
    expect(s.words.map((w) => [w.text, w.from, w.to])).toEqual([
      ["Most", 0, 15],
      ["people", 30, 45],
      ["never", 60, 75],
      ["edit.", 90, 105],
    ]);
    expect(s.layers).toEqual([
      expect.objectContaining({
        id: "captions",
        template: "vyera/captions",
        pass: "fg",
        from: 0,
        to: 300,
      }),
    ]);
    expect(s.captions?.length).toBeGreaterThan(0);
    // Music defaults to on, and picks the theme's first mood.
    expect(s.music).toEqual({
      mood: "calm",
      asset: "asset:base/assets/calm.mp3",
      gainDb: -18,
      duck: true,
    });
    expect(s.issues).toEqual([]);
  });

  it("re-times words through cuts and reports emphasis on cut words", () => {
    const s = compose({
      ...base,
      project: project({
        decisions: {
          // Keep 0–1 s and 2–4 s: "people" is cut.
          cuts: [
            { from: 0, to: 30 },
            { from: 60, to: 120 },
          ],
          emphasis: [{ word: 2, strength: 2 }, { word: 1 }, { word: 9 }],
          wordFixes: { edit: "edit videos" },
        },
      }),
    });
    expect(s.frames).toBe(90);
    expect(s.words.map((w) => [w.text, w.from, w.to, w.emphasis])).toEqual([
      ["Most", 0, 15, 0],
      ["never", 30, 45, 2],
      ["edit", 60, 66, 0],
      ["videos.", 66, 75, 0],
    ]);
    expect(s.issues).toEqual([
      {
        where: "/decisions/emphasis/2",
        message: "word 9 does not exist (the transcript has 4 words)",
      },
      { where: "/decisions/emphasis/1", message: 'word 1 ("people") was cut' },
    ]);
  });

  it("places layers in passes, clips them to the edit, and resolves sources", () => {
    const s = compose({
      ...base,
      projectDir: "/projects/take.vyera",
      project: project({
        decisions: { captions: { enabled: false } },
        layers: [
          {
            id: "word",
            type: "template",
            component: "backdrop/big-word",
            props: { text: "NEVER" },
            behindSubject: true,
            from: 60,
            to: 90,
          },
          { id: "logo", type: "image", src: "logo.png", to: 999 },
          { id: "late", type: "text", text: "bye", from: 400 },
          {
            id: "glow",
            type: "shape",
            shape: "ellipse",
            props: { colour: "#FFFFFF" },
            behindSubject: true,
          },
        ],
      }),
    });
    expect(s.captions).toBeNull();
    expect(s.needsMatte).toBe(true);
    expect(s.layers).toEqual([
      {
        id: "word",
        template: "backdrop/big-word",
        pass: "bg",
        from: 60,
        to: 90,
        z: 0,
        origin: "skill",
        props: { text: "NEVER" },
      },
      {
        id: "logo",
        template: "vyera/image",
        pass: "fg",
        from: 0,
        to: 300,
        z: 0,
        origin: "skill",
        props: { src: path.resolve("/projects/take.vyera", "logo.png"), fit: "cover" },
      },
      {
        id: "glow",
        template: "vyera/shape",
        pass: "bg",
        from: 0,
        to: 300,
        z: 1,
        origin: "skill",
        props: { shape: "ellipse", colour: "#FFFFFF" },
      },
    ]);
    expect(s.issues.map((i) => i.where)).toEqual(["/layers/1", "/layers/2"]);
  });

  it("resolves camera lengths, sounds and music from the theme", () => {
    const s = compose({
      ...base,
      project: project({
        timebase: { fps: [60, 1] },
        decisions: {
          camera: [
            { at: 100, move: "push-in", amount: 1.08 },
            { at: 10, move: "shake", amount: 0.5 },
            { at: 50, move: "pan-left", amount: 1, duration: 7 },
          ],
          sfx: [
            { at: 30, cue: "impact", gain: 3 },
            { at: 40, cue: "whoosh" },
          ],
          music: { enabled: true, mood: "hype" },
        },
      }),
    });
    // Theme motion is in 30 fps frames, so it doubles at 60 fps.
    expect(s.camera).toEqual([
      { from: 10, to: 28, move: "shake", amount: 0.5 },
      { from: 50, to: 57, move: "pan-left", amount: 1 },
      { from: 100, to: 140, move: "push-in", amount: 1.08 },
    ]);
    expect(s.sfx).toEqual([
      { at: 30, cue: "impact", asset: "asset:backdrop/assets/impact.wav", gainDb: -3 },
    ]);
    expect(s.music).toBeNull();
    expect(s.issues.map((i) => i.message)).toEqual([
      'the theme has no "whoosh" sound; it has: impact',
      'the theme has no "hype" music; it has: calm',
    ]);
  });

  it("works without a transcript but says what it cannot do", () => {
    const s = compose({
      ...base,
      words: null,
      project: project({ decisions: { emphasis: [{ word: 0 }] } }),
    });
    expect(s.words).toEqual([]);
    expect(s.issues.map((i) => i.where)).toEqual(["/decisions/emphasis/0", "/decisions/captions"]);
  });

  it("trims cuts past the end and refuses an empty edit", () => {
    const s = compose({
      ...base,
      project: project({ decisions: { cuts: [{ from: 250, to: 400 }] } }),
    });
    expect(s.frames).toBe(50);
    expect(s.issues[0]?.where).toBe("/decisions/cuts");
    expect(() =>
      compose({ ...base, project: project({ decisions: { cuts: [{ from: 400, to: 500 }] } }) }),
    ).toThrow(ComposeError);
  });

  it("is deterministic", () => {
    const p = project({ decisions: { sfx: [{ at: 5, cue: "impact" }] } });
    expect(JSON.stringify(compose({ ...base, project: p }))).toBe(
      JSON.stringify(compose({ ...base, project: p })),
    );
  });
});
