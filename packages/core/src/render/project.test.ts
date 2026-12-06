import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalysisCache } from "../analysis/cache.js";
import { analyseProject } from "../analysis/project.js";
import { createProject, loadProject } from "../project/folder.js";
import { readJson } from "../project/io.js";
import { hasChrome } from "../runtime/chrome.js";
import { runTool } from "../runtime/index.js";
import { Jobs } from "../runtime/jobs.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg, makeClip } from "../testing/media.js";
import { type RenderProjectResult, startRender, takeName } from "./project.js";

describe("takeName", () => {
  it("names renders after the project folder", () => {
    expect(takeName(path.join("a", "take1.vyera"))).toBe("take1");
    expect(takeName(path.join("a", "edit"))).toBe("edit");
  });
});

describe.runIf(hasFfmpeg() && hasChrome())("rendering a project", { timeout: 120_000 }, () => {
  let tmp: string;
  let cache: AnalysisCache;
  let registry: SkillRegistry;
  let dir: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-render-project-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
    const skill = path.join(tmp, "skills", "demo");
    await mkdir(path.join(skill, "themes"), { recursive: true });
    await writeFile(
      path.join(skill, "manifest.json"),
      JSON.stringify({
        name: "demo",
        version: "0.1.0",
        engine: ">=0.0",
        description: "demo",
        inputs: ["talking-head"],
        themes: ["plain"],
        defaultTheme: "plain",
        license: "Apache-2.0",
      }),
    );
    await writeFile(path.join(skill, "SKILL.md"), "# demo");
    await writeFile(path.join(skill, "themes", "plain.json"), JSON.stringify({}));
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
    const clip = await makeClip(path.join(tmp, "take.mp4"), { seconds: 1, size: "216x384" });
    ({ dir } = await createProject({
      clip,
      look: { skill: { name: "demo", version: "0.1.0" }, theme: "demo/plain" },
      output: { size: [216, 384] },
    }));
    await analyseProject(dir, ["normalise"], { cache });
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  it("renders a proxy as a job, with a sidecar naming the revision", async () => {
    const jobs = new Jobs(path.join(tmp, "jobs"));
    const job = await startRender(jobs, dir, "proxy", { cache, registry });
    expect(job.status).toBe("running");
    const done = await jobs.wait<RenderProjectResult>(job.id);
    expect(done.error).toBeNull();
    expect(done.status).toBe("done");
    const r = done.result as RenderProjectResult;
    expect(r.file).toBe(path.join(dir, "renders", "take.proxy.mp4"));
    const revision = (await loadProject(dir)).revision.number;
    expect([r.revision, r.frames, r.seconds]).toEqual([revision, 30, 1]);
    expect(r.loudness.measured).not.toBeNull();
    const info = (await readJson(r.info)) as { revision: number; mode: string; file: string };
    expect([info.revision, info.mode, info.file]).toEqual([revision, "proxy", "take.proxy.mp4"]);
    const { stdout } = await runTool("ffprobe", [
      ...["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "csv=p=0"],
      r.file,
    ]);
    expect(stdout.toString().trim().split(/\r?\n/).sort()).toEqual(["audio", "video,216,384"]);
    // Nothing half-written left over.
    expect((await readdir(path.join(dir, "renders"))).sort()).toEqual([
      "take.proxy.json",
      "take.proxy.mp4",
    ]);
  });
});
