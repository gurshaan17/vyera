import { createHash } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AnalyserName } from "@vyera/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractFrame } from "../render/frames.js";
import { hasModel } from "../runtime/models.js";
import { brightnessMatter } from "../testing/matte.js";
import { hasFfmpeg, imageSize, makeLavfi, pixelAt } from "../testing/media.js";
import { AnalysisCache } from "./cache.js";
import {
  createMatteAnalyser,
  type MatteResult,
  type Matter,
  matteAnalyser,
  matteSize,
  RVM_MODEL,
  rvmRatio,
} from "./matte.js";
import { normaliseAnalyser } from "./normalise.js";
import { type Registry, runAnalyses } from "./planner.js";
import { probeAnalyser } from "./probe.js";
import type { Analyser } from "./types.js";

const rvmInstalled = await hasModel(RVM_MODEL);

describe("matte sizing", () => {
  it("fits within 540×960 either way round, keeping the aspect", () => {
    expect(matteSize(1080, 1920)).toEqual([540, 960]);
    expect(matteSize(1920, 1080)).toEqual([960, 540]);
    expect(matteSize(3840, 2160)).toEqual([960, 540]);
    expect(matteSize(1080, 1080)).toEqual([540, 540]);
    expect(matteSize(320, 240)).toEqual([320, 240]);
    expect(matteSize(1081, 1921)).toEqual([540, 960]);
  });

  it("runs RVM's internal pass at about 360 px", () => {
    expect(rvmRatio(540, 960)).toBe(0.375);
    expect(rvmRatio(320, 240)).toBe(1);
  });
});

const brightness = brightnessMatter;

describe.runIf(hasFfmpeg())("matte analyser", { timeout: 60_000 }, () => {
  let tmp: string;
  let cache: AnalysisCache;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-matte-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
  });
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  const registryWith = (matte: Analyser) =>
    new Map<AnalyserName, Analyser>(
      [probeAnalyser, normaliseAnalyser, matte].map((a) => [a.name, a as Analyser]),
    ) as Registry;

  const run = async (clip: string, matte: Analyser, signal?: AbortSignal) => {
    const runs = await runAnalyses({
      source: clip,
      sha256: createHash("sha256").update(clip).digest("hex"),
      fps: [30, 1],
      cache,
      needs: ["matte"],
      registry: registryWith(matte),
      signal,
    });
    const entry = runs.get("matte")?.entry;
    if (!entry) throw new Error("no matte run");
    return { result: entry.result as MatteResult, dir: entry.dir };
  };

  it("writes one matte frame per video frame, aligned frame for frame", async () => {
    const clip = await makeLavfi(path.join(tmp, "count.mp4"), "testsrc2=s=320x240", {
      seconds: 2,
    });
    const { result, dir } = await run(
      clip,
      createMatteAnalyser(async () => brightness, brightness),
    );
    expect(result).toMatchObject({
      file: "matte.mkv",
      size: [320, 240],
      frames: 60,
      fps: [30, 1],
      model: { id: "brightness", license: "CC0-1.0" },
    });
    expect(result.coverage).toHaveLength(2);
    const matte = path.join(dir, "matte.mkv");
    // Frame n of the matte is the brightness of frame n of the clip (testsrc2 changes every
    // frame, so an off-by-one shows).
    for (const n of [0, 1, 29, 59]) {
      const v = path.join(tmp, `v${n}.png`);
      const m = path.join(tmp, `m${n}.png`);
      await extractFrame(clip, n, [30, 1], v);
      await extractFrame(matte, n, [30, 1], m);
      expect(await imageSize(m)).toEqual([320, 240]);
      for (const [x, y] of [
        [40, 60],
        [200, 180],
        [300, 20],
      ] as const) {
        const [r, g, b] = await pixelAt(v, x, y);
        const [a] = await pixelAt(m, x, y);
        expect(Math.abs((a ?? 0) - (r + g + b) / 3), `frame ${n} at ${x},${y}`).toBeLessThan(16);
      }
    }
  });

  it("reports how much of the frame the subject covers each second", async () => {
    const clip = await makeLavfi(
      path.join(tmp, "half.mp4"),
      "color=c=black:s=320x240,drawbox=x=0:y=0:w=160:h=240:color=white:t=fill",
      { seconds: 1.5 },
    );
    const { result } = await run(
      clip,
      createMatteAnalyser(async () => brightness, brightness),
    );
    expect(result.coverage).toHaveLength(2);
    for (const c of result.coverage) expect(c).toBeCloseTo(0.5, 1);
  });

  it("stops when cancelled and caches nothing", async () => {
    const clip = await makeLavfi(path.join(tmp, "long.mp4"), "testsrc2=s=320x240", {
      seconds: 4,
    });
    const controller = new AbortController();
    const slow: Matter = {
      ...brightness,
      async infer(rgb, w, h) {
        controller.abort();
        return brightness.infer(rgb, w, h);
      },
    };
    const analyser = createMatteAnalyser(async () => slow, { id: "slow", sha256: "1".repeat(64) });
    await expect(run(clip, analyser, controller.signal)).rejects.toThrow();
    // A fresh run computes it again rather than finding a half-written entry.
    const again = await run(clip, analyser);
    expect(again.result.frames).toBe(120);
  });

  it("has nothing to matte in a clip without a picture", async () => {
    const { makeAudio } = await import("../testing/media.js");
    const audio = await makeAudio(path.join(tmp, "voice.wav"), 1);
    const { result } = await run(
      audio,
      createMatteAnalyser(async () => brightness, brightness),
    );
    expect(result).toMatchObject({ file: null, frames: 0, coverage: [] });
  });

  // The real model: runs where it is installed (`~/.vyera/models`), or with VYERA_TEST_RVM=1
  // to download it. CI does neither, so it never fetches GPL weights.
  it.runIf(process.env.VYERA_TEST_RVM === "1" || rvmInstalled)(
    "runs Robust Video Matting",
    async () => {
      const clip = await makeLavfi(path.join(tmp, "rvm.mp4"), "testsrc2=s=1080x1920", {
        seconds: 1,
      });
      const t = performance.now();
      const { result, dir } = await run(clip, matteAnalyser);
      const fps = 30 / ((performance.now() - t) / 1000);
      expect(result).toMatchObject({
        file: "matte.mkv",
        size: [540, 960],
        frames: 30,
        model: { id: RVM_MODEL.id, sha256: RVM_MODEL.sha256, license: "GPL-3.0" },
      });
      await access(path.join(dir, "matte.mkv"));
      console.log(`RVM matte at 540×960: ${fps.toFixed(1)} fps including decode and encode`);
    },
    120_000,
  );
});
