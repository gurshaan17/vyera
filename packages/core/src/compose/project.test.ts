import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalysisCache } from "../analysis/cache.js";
import { analyseProject } from "../analysis/project.js";
import { createProject } from "../project/folder.js";
import { updateProject } from "../project/revisions.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg, makeClip } from "../testing/media.js";
import { composeProject } from "./project.js";

describe.runIf(hasFfmpeg())("composeProject", () => {
  let tmp: string;
  let cache: AnalysisCache;
  let registry: SkillRegistry;
  const look = { skill: { name: "demo", version: "0.1.0" }, theme: "demo/plain" };

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-compose-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
    const skill = path.join(tmp, "skills", "demo");
    await mkdir(path.join(skill, "themes"), { recursive: true });
    await writeFile(
      path.join(skill, "manifest.json"),
      JSON.stringify({
        name: "demo",
        version: "0.2.0",
        engine: ">=0.0",
        description: "demo",
        inputs: ["talking-head"],
        themes: ["plain"],
        defaultTheme: "plain",
        license: "Apache-2.0",
      }),
    );
    await writeFile(path.join(skill, "SKILL.md"), "# demo");
    await writeFile(
      path.join(skill, "themes", "plain.json"),
      JSON.stringify({ palette: { ink: "#000000" } }),
    );
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  it("needs analysis first", async () => {
    const clip = await makeClip(path.join(tmp, "a.mp4"), { seconds: 1 });
    const { dir } = await createProject({ clip, look });
    await expect(composeProject(dir, { cache, registry })).rejects.toThrow(/not been analysed/);
  });

  it("composes from the locked analysis and the installed theme", async () => {
    const clip = await makeClip(path.join(tmp, "b.mp4"), { seconds: 2, fps: "25" });
    const { dir } = await createProject({ clip, look });
    await analyseProject(dir, ["normalise"], { cache });
    await updateProject(
      dir,
      [
        {
          op: "add",
          path: "/layers/-",
          value: { id: "bg", type: "shape", shape: "rect", behindSubject: true },
        },
      ],
      "Add a backdrop",
    );

    const { scene } = await composeProject(dir, { cache, registry });
    expect(scene).toMatchObject({
      frames: 50,
      fps: [25, 1],
      themeRef: "demo/plain",
      needsMatte: true,
    });
    expect(scene.source.file).toBe(clip);
    expect(scene.theme.palette).toEqual({ ink: "#000000" });
    // No transcript: captions are on by default, so that is reported too.
    expect(scene.issues.map((i) => i.where)).toEqual([
      "/decisions/captions",
      "/look/skill/version",
      "/layers",
    ]);

    await cache.clear();
    await expect(composeProject(dir, { cache, registry })).rejects.toThrow(
      /cached normalise@1 output is missing/,
    );
  });
});
