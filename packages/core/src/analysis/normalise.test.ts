import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AnalyserName, Fps } from "@vyera/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasFfmpeg, makeClip, makeRotated, makeVfr } from "../testing/media.js";
import { AnalysisCache } from "./cache.js";
import { countFrames, normaliseAnalyser, normaliseReasons } from "./normalise.js";
import { type ProbeResult, probeFile } from "./probe.js";
import type { AnalysisContext } from "./types.js";

const probeOf = (
  over: Partial<NonNullable<ProbeResult["video"]>> = {},
  audioStart = 0,
): ProbeResult => ({
  container: "mov",
  durationMs: 1000,
  video: {
    index: 0,
    codec: "h264",
    width: 1080,
    height: 1920,
    rotation: 0,
    displaySize: [1080, 1920],
    pixFmt: "yuv420p",
    nominalFps: [30, 1],
    averageFps: [30, 1],
    vfr: false,
    startMs: 0,
    ...over,
  },
  audio: [{ index: 1, codec: "aac", sampleRate: 48000, channels: 2, startMs: audioStart }],
  fps: [30, 1],
});

describe("normaliseReasons", () => {
  it("is empty for a clean CFR clip at the timebase", () => {
    expect(normaliseReasons(probeOf(), [30, 1])).toEqual([]);
  });

  it("lists every problem", () => {
    expect(
      normaliseReasons(probeOf({ vfr: true, rotation: 90, width: 1081 }, 180), [30, 1]),
    ).toEqual([
      "variable frame rate",
      "rotated 90°",
      "audio starts 180 ms from the video",
      "odd frame size",
    ]);
    expect(normaliseReasons(probeOf(), [30000, 1001])).toEqual([
      "frame rate 30 differs from the timebase 30000/1001",
    ]);
  });
});

describe.runIf(hasFfmpeg())("normaliseAnalyser", () => {
  let tmp: string;
  let cache: AnalysisCache;
  let cfr: string;

  async function normalise(source: string, fps?: Fps) {
    const probe = await probeFile(source);
    const ctx: AnalysisContext = {
      source,
      sha256: "0".repeat(64),
      fps: fps ?? probe.fps,
      cache,
      input: <T>(name: AnalyserName) => {
        expect(name).toBe("probe");
        return { key: "", dir: "", result: probe as T };
      },
    };
    const work = await mkdtemp(path.join(tmp, "work-"));
    const result = await normaliseAnalyser.run(ctx, work);
    return { result, work, probe };
  }

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-normalise-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
    cfr = await makeClip(path.join(tmp, "cfr.mp4"), { fps: "30", seconds: 2 });
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  it("uses a clean source as it is", async () => {
    const { result } = await normalise(cfr);
    expect(result).toMatchObject({ reasons: [], file: null, frames: 60, size: [320, 240] });
  });

  it("makes VFR constant without losing time", async () => {
    const vfr = await makeVfr(cfr, path.join(tmp, "vfr.mp4"));
    expect(await countFrames(vfr)).toBeLessThan(60);
    const { result, work } = await normalise(vfr);
    expect(result.reasons).toContain("variable frame rate");
    expect(result.file).toBe("mezzanine.mov");
    expect(Math.abs(result.frames - 60)).toBeLessThanOrEqual(1);
    const m = await probeFile(path.join(work, "mezzanine.mov"));
    expect(m.video).toMatchObject({ vfr: false, averageFps: [30, 1] });
    expect(m.audio[0]).toMatchObject({ codec: "pcm_s16le", sampleRate: 48000 });
  });

  it("applies rotation", async () => {
    const rotated = await makeRotated(cfr, path.join(tmp, "rotated.mp4"));
    const { result, work } = await normalise(rotated);
    expect(result).toMatchObject({ reasons: ["rotated 90°"], size: [240, 320] });
    const m = await probeFile(path.join(work, "mezzanine.mov"));
    expect(m.video).toMatchObject({ rotation: 0, displaySize: [240, 320] });
  });

  it("retimes to a different timebase and reports progress", async () => {
    const seen: number[] = [];
    const probe = await probeFile(cfr);
    const work = await mkdtemp(path.join(tmp, "work-"));
    const result = await normaliseAnalyser.run(
      {
        source: cfr,
        sha256: "0".repeat(64),
        fps: [25, 1],
        cache,
        input: <T>() => ({ key: "", dir: "", result: probe as T }),
        onProgress: (f) => seen.push(f),
      },
      work,
    );
    expect(result.frames).toBe(50);
    expect(seen.at(-1)).toBe(1);
  });
});
