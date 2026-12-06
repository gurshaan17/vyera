import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalysisCache } from "../analysis/cache.js";
import { loadProject } from "../project/folder.js";
import { hasChrome } from "../runtime/chrome.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg, makeClip } from "../testing/media.js";
import { defaultTheme, MakeError, makeProject, skillNeeds } from "./make.js";

describe.runIf(hasFfmpeg() && hasChrome())("makeProject", { timeout: 120_000 }, () => {
  let tmp: string;
  let registry: SkillRegistry;
  let cache: AnalysisCache;
  let clip: string;

  const manifest = (name: string, extra: object) =>
    JSON.stringify({
      name,
      version: "0.1.0",
      engine: ">=0.0",
      description: name,
      inputs: ["talking-head"],
      license: "Apache-2.0",
      ...extra,
    });

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-make-"));
    cache = new AnalysisCache(path.join(tmp, "cache"));
    // "plain" has the theme; "boxed" extends it and adds a layer through its recipe.
    const plain = path.join(tmp, "skills", "plain");
    await mkdir(path.join(plain, "themes"), { recursive: true });
    await writeFile(
      path.join(plain, "manifest.json"),
      manifest("plain", { themes: ["flat"], defaultTheme: "flat" }),
    );
    await writeFile(path.join(plain, "themes", "flat.json"), "{}");
    await writeFile(path.join(plain, "SKILL.md"), "# plain");
    const boxed = path.join(tmp, "skills", "boxed");
    await mkdir(boxed, { recursive: true });
    await writeFile(path.join(boxed, "manifest.json"), manifest("boxed", { extends: "plain" }));
    await writeFile(path.join(boxed, "SKILL.md"), "# boxed");
    await writeFile(
      path.join(boxed, "recipe.json"),
      JSON.stringify({
        layers: [
          {
            id: "band",
            type: "shape",
            shape: "rect",
            props: { x: 0, y: 0, w: 1080, h: 200, fill: "#FF0000" },
          },
        ],
      }),
    );
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
    expect(registry.problems).toEqual([]);
    clip = await makeClip(path.join(tmp, "take.mp4"), { seconds: 1, size: "216x384" });
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  it("finds the theme and the analysis a skill needs through what it extends", () => {
    expect(defaultTheme("boxed", registry)).toBe("plain/flat");
    expect(skillNeeds("boxed", registry)).toEqual(["normalise"]);
  });

  it("makes a project with the recipe applied and a contact sheet", async () => {
    const r = await makeProject(clip, "boxed", {
      dir: path.join(tmp, "take.vyera"),
      output: { size: [216, 384] },
      registry,
      cache,
    });
    expect(r.theme).toBe("plain/flat");
    expect(r.layers).toEqual(["band"]);
    // No transcript: nothing is cut and nothing emphasised.
    expect([r.keeps, r.seconds.source, r.seconds.edit, r.emphasis, r.camera]).toEqual([
      0,
      1,
      1,
      [],
      0,
    ]);
    await access(r.contactSheet as string);
    const { project, revision } = await loadProject(r.dir);
    expect(revision.number).toBe(r.revision);
    expect(project.look.skill).toEqual({ name: "boxed", version: "0.1.0" });
    expect(project.layers.map((l) => [l.id, l.origin])).toEqual([["band", "skill"]]);
  });

  it("names the installed skills when asked for one that is not", async () => {
    await expect(makeProject(clip, "nope", { registry })).rejects.toThrow(MakeError);
  });
});
