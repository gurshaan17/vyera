import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasFfmpeg, makeBursts, makeClip } from "../testing/media.js";
import { AnalysisCache } from "./cache.js";
import { runAnalyses } from "./planner.js";
import {
  adaptiveThreshold,
  analyseEnvelope,
  complement,
  DEFAULT_SILENCE_SETTINGS,
  type SilenceResult,
  speechSpans,
} from "./silence.js";

describe("silence maths", () => {
  it("bridges short pauses and drops clicks", () => {
    //            0    10   20   30   40   50 ... (ms)
    const env = [-80, -20, -20, -80, -20, -20, ...Array(30).fill(-80), -20, ...Array(30).fill(-80)];
    const spans = speechSpans(env, -50, { minSilenceMs: 200, minSpeechMs: 20 });
    // The 10 ms gap is bridged; the 10 ms click at 360 ms is too short to be speech.
    expect(spans).toEqual([{ start: 10, end: 60 }]);
  });

  it("finds the complement", () => {
    expect(
      complement(
        [
          { start: 100, end: 200 },
          { start: 300, end: 400 },
        ],
        500,
      ),
    ).toEqual([
      { start: 0, end: 100 },
      { start: 200, end: 300 },
      { start: 400, end: 500 },
    ]);
    expect(complement([], 50)).toEqual([{ start: 0, end: 50 }]);
  });

  it("adapts the threshold to the room", () => {
    const quiet = [...Array(50).fill(-70), ...Array(50).fill(-20)];
    const noisy = [...Array(50).fill(-38), ...Array(50).fill(-18)];
    expect(adaptiveThreshold(quiet).thresholdDb).toBe(-55);
    expect(adaptiveThreshold(noisy).thresholdDb).toBe(-32);
  });

  it("handles silence and no audio", () => {
    expect(analyseEnvelope([]).speech).toEqual([]);
    const flat = analyseEnvelope(Array(100).fill(-100), DEFAULT_SILENCE_SETTINGS);
    expect(flat.speech).toEqual([]);
    expect(flat.silence).toEqual([{ start: 0, end: 1000 }]);
  });
});

describe.runIf(hasFfmpeg())("silenceAnalyser", () => {
  let tmp: string;
  let cache: AnalysisCache;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-silence-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  const silence = async (source: string) => {
    const runs = await runAnalyses({
      source,
      sha256: createHash("sha256").update(source).digest("hex"),
      fps: [30, 1],
      cache,
      needs: ["silence"],
    });
    return runs.get("silence")?.entry.result as SilenceResult;
  };

  it("finds speech bursts to within a hop or two", async () => {
    const r = await silence(await makeBursts(path.join(tmp, "bursts.wav"), 3, 0.5));
    expect(r.durationMs).toBe(3000);
    expect(r.speech).toHaveLength(3);
    r.speech.forEach((s, i) => {
      expect(Math.abs(s.start - i * 1000)).toBeLessThanOrEqual(20);
      expect(Math.abs(s.end - (i * 1000 + 500))).toBeLessThanOrEqual(20);
    });
    expect(r.peakDb).toBeGreaterThan(-12);
  });

  it("reads audio from a video clip", async () => {
    const r = await silence(await makeClip(path.join(tmp, "tone.mp4"), { seconds: 1 }));
    expect(r.speech).toHaveLength(1);
    expect(r.envelope.length).toBeGreaterThanOrEqual(95);
  });
});
