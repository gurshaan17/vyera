import { describe, expect, it } from "vitest";
import { AnalysisLock, JsonPointer, Patch, Revision, revisionFileName } from "./revision.js";

const project = {
  vyera: "0.2",
  timebase: { fps: [30, 1] },
  source: { path: "t.mp4", sha256: "0".repeat(64), kind: "talking-head" },
  output: { size: [1080, 1920], platform: "generic-vertical", loudness: -14 },
  look: { skill: { name: "base", version: "0.0.0" }, theme: "base/plain" },
};

describe("JSON Patch", () => {
  it("accepts the six RFC 6902 operations", () => {
    const patch = [
      { op: "replace", path: "/look/overrides/palette.accent", value: "#FF7A00" },
      { op: "add", path: "/layers/-", value: { id: "l3", type: "captions" } },
      { op: "remove", path: "/decisions/sfx/0" },
      { op: "move", from: "/layers/0", path: "/layers/1" },
      { op: "copy", from: "/layers/0", path: "/layers/-" },
      { op: "test", path: "/vyera", value: "0.2" },
    ];
    expect(Patch.safeParse(patch).success).toBe(true);
  });

  it("validates pointers, including escapes", () => {
    expect(JsonPointer.safeParse("/a~1b/c~0d").success).toBe(true);
    expect(JsonPointer.safeParse("a/b").success).toBe(false);
    expect(JsonPointer.safeParse("/a~2").success).toBe(false);
  });

  it("refuses operations on the whole project and unknown ops", () => {
    expect(Patch.safeParse([{ op: "replace", path: "", value: {} }]).success).toBe(false);
    expect(Patch.safeParse([{ op: "merge", path: "/a", value: 1 }]).success).toBe(false);
    expect(Patch.safeParse([{ op: "add", path: "/a" }]).success).toBe(false);
  });
});

describe("revision", () => {
  it("holds a snapshot, the patch and a message", () => {
    const r = Revision.parse({
      vyera: "0.2",
      number: 1,
      createdAt: "2026-12-06T10:00:00Z",
      author: "engine",
      message: "Create project",
      patch: [],
      snapshot: project,
    });
    expect(r.snapshot.layers).toEqual([]);
  });

  it("rejects an invalid snapshot or an empty message", () => {
    const base = {
      vyera: "0.2",
      number: 2,
      createdAt: "2026-12-06T10:00:00+01:00",
      author: "agent",
      patch: [],
    };
    expect(Revision.safeParse({ ...base, message: "x", snapshot: { vyera: "0.2" } }).success).toBe(
      false,
    );
    expect(Revision.safeParse({ ...base, message: "", snapshot: project }).success).toBe(false);
  });

  it("names revision files with four digits", () => {
    expect(revisionFileName(1)).toBe("0001.json");
    expect(revisionFileName(123)).toBe("0123.json");
    expect(() => revisionFileName(0)).toThrow();
  });
});

describe("analysis lock", () => {
  it("records analyser refs, cache keys and models", () => {
    const lock = {
      vyera: "0.2",
      engine: "0.1.0",
      source: "a".repeat(64),
      analysers: {
        words: {
          ref: "words@1",
          cacheKey: "b".repeat(64),
          model: { name: "ggml-base.en", sha256: "c".repeat(64), license: "MIT" },
        },
        silence: { ref: "silence@1", cacheKey: "d".repeat(64) },
      },
    };
    expect(AnalysisLock.safeParse(lock).success).toBe(true);
    expect(
      AnalysisLock.safeParse({ ...lock, analysers: { vibes: lock.analysers.silence } }).success,
    ).toBe(false);
  });
});
