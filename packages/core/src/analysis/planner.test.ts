import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AnalyserName } from "@vyera/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProject, loadProject } from "../project/folder.js";
import { history } from "../project/revisions.js";
import { hasFfmpeg, makeClip, makeRotated } from "../testing/media.js";
import { AnalysisCache } from "./cache.js";
import type { NormaliseResult } from "./normalise.js";
import { plan, type Registry, runAnalyses } from "./planner.js";
import { analyseProject, analysisFile, readAnalysisLock } from "./project.js";
import type { Analyser } from "./types.js";

const fake = (name: AnalyserName, needs: AnalyserName[] = [], run?: Analyser["run"]): Analyser => ({
  name,
  ref: `${name}@1`,
  needs,
  run: run ?? (async () => ({ name })),
});
const registry = (...as: Analyser[]): Registry => new Map(as.map((a) => [a.name, a]));

describe("plan", () => {
  it("orders dependencies first, once each", () => {
    const r = registry(
      fake("probe"),
      fake("normalise", ["probe"]),
      fake("words", ["normalise"]),
      fake("silence", ["normalise"]),
    );
    expect(plan(["words", "silence", "probe"], r).map((a) => a.name)).toEqual([
      "probe",
      "normalise",
      "words",
      "silence",
    ]);
  });

  it("explains missing analysers and cycles", () => {
    expect(() => plan(["matte"], registry(fake("probe")))).toThrow(
      /"matte" analyser is not available/,
    );
    expect(() => plan(["words"], registry(fake("words", ["faces"])))).toThrow(/needed by words/);
    expect(() =>
      plan(["words"], registry(fake("words", ["beats"]), fake("beats", ["words"]))),
    ).toThrow(/words → beats → words/);
  });
});

describe("runAnalyses", () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-planner-"));
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  const base = () => ({
    source: "/x",
    sha256: "b".repeat(64),
    fps: [30, 1] as [number, number],
    cache: new AnalysisCache(tmp),
  });

  it("passes inputs along and uses the cache the second time", async () => {
    let runs = 0;
    const r = registry(
      fake("probe", [], async () => {
        runs++;
        return { fps: 30 };
      }),
      fake("normalise", ["probe"], async (ctx) => ({
        from: ctx.input<{ fps: number }>("probe").result.fps,
      })),
    );
    const progress: string[] = [];
    const first = await runAnalyses({ ...base(), needs: ["normalise"], registry: r });
    const second = await runAnalyses({
      ...base(),
      needs: ["normalise"],
      registry: r,
      onProgress: (p) => progress.push(`${p.analyser}:${p.cached}`),
    });
    expect(first.get("normalise")?.entry.result).toEqual({ from: 30 });
    expect(runs).toBe(1);
    expect(second.get("probe")?.cached).toBe(true);
    expect(progress).toEqual(["probe:true", "normalise:true"]);
  });

  it("refuses an undeclared input", async () => {
    const r = registry(
      fake("probe"),
      fake("silence", [], async (ctx) => ctx.input("probe")),
    );
    await expect(
      runAnalyses({ ...base(), needs: ["probe", "silence"], registry: r }),
    ).rejects.toThrow(/without declaring it/);
  });
});

describe.runIf(hasFfmpeg())("analyseProject", () => {
  let tmp: string;
  let cache: AnalysisCache;
  const look = { skill: { name: "backdrop", version: "0.1.0" }, theme: "backdrop/ink" };

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-analyse-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  it("runs, locks and records analysis as a revision", async () => {
    const src = await makeClip(path.join(tmp, "flat.mp4"), { fps: "30", seconds: 1 });
    const clip = await makeRotated(src, path.join(tmp, "phone.mp4"));
    const { dir } = await createProject({ clip, look });

    const a = await analyseProject(dir, ["normalise"], { cache });
    const n = a.runs.get("normalise");
    const result = n?.entry.result as NormaliseResult;
    expect(result.reasons).toEqual(["rotated 90°"]);
    expect(n && result.file && analysisFile(n, result.file)).toMatch(/mezzanine\.mov$/);
    expect(a.project.project.analysis).toEqual({ probe: "probe@1", normalise: "normalise@1" });

    const lock = await readAnalysisLock(dir);
    expect(lock?.analysers.normalise?.cacheKey).toBe(n?.entry.key);
    expect((await history(dir)).at(-1)).toMatchObject({
      author: "engine",
      message: "Analyse: probe, normalise",
    });

    // Again: all cached, and no new revision.
    const b = await analyseProject(dir, ["normalise"], { cache });
    expect([...b.runs.values()].every((r) => r.cached)).toBe(true);
    expect((await history(dir)).length).toBe(2);
  });

  it("refuses when the clip changed", async () => {
    const clip = await makeClip(path.join(tmp, "take.mp4"), { seconds: 1 });
    const { dir } = await createProject({ clip, look });
    await writeFile(clip, "replaced");
    await expect(analyseProject(dir, ["probe"], { cache })).rejects.toThrow(/source clip changed/);
    expect((await loadProject(dir)).revision.number).toBe(1);
  });
});
