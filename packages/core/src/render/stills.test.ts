import { access, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalysisCache } from "../analysis/cache.js";
import { analyseProject } from "../analysis/project.js";
import { createProject, loadProject } from "../project/folder.js";
import { updateProject } from "../project/revisions.js";
import { hasChrome } from "../runtime/chrome.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { analysersWithBrightnessMatte } from "../testing/matte.js";
import { hasFfmpeg, imageSize, makeClip, makeLavfi, pixelAt } from "../testing/media.js";
import { renderContactSheet, renderStills, spreadFrames, timecode } from "./stills.js";

describe("stills helpers", () => {
  it("spreads frames over the edit", () => {
    expect(spreadFrames(60, 6)).toEqual([5, 15, 25, 35, 45, 55]);
    expect(spreadFrames(3, 9)).toEqual([0, 1, 2]);
    expect(spreadFrames(100, 1)).toEqual([50]);
  });

  it("formats timecodes", () => {
    expect(timecode(0)).toBe("0:00.00");
    expect(timecode(4.2)).toBe("0:04.20");
    expect(timecode(83.456)).toBe("1:23.46");
  });
});

describe.runIf(hasFfmpeg() && hasChrome())("stills and contact sheets", { timeout: 60_000 }, () => {
  let tmp: string;
  let cache: AnalysisCache;
  let registry: SkillRegistry;
  let dir: string;
  let rev: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-stills-"));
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

    const clip = await makeClip(path.join(tmp, "take.mp4"), { seconds: 2 });
    ({ dir } = await createProject({
      clip,
      look: { skill: { name: "demo", version: "0.1.0" }, theme: "demo/plain" },
      output: { size: [216, 384] },
    }));
    await analyseProject(dir, ["normalise"], { cache });
    await updateProject(
      dir,
      [
        {
          op: "add",
          path: "/layers/-",
          value: {
            id: "bar",
            type: "shape",
            shape: "rect",
            from: 30,
            props: { x: 0, y: 1700, w: 1080, h: 220, fill: "#FF0000" },
          },
        },
      ],
      "Add a bar for the second half",
    );
    rev = `r${String((await loadProject(dir)).revision.number).padStart(4, "0")}`;
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  it("renders exact frames, named by revision and frame", async () => {
    const r = await renderStills(dir, [0, 45], { cache, registry });
    expect(`r${String(r.revision).padStart(4, "0")}`).toBe(rev);
    expect(r.stills.map((s) => [s.frame, s.seconds, path.basename(s.file)])).toEqual([
      [0, 0, `${rev}-f000000.png`],
      [45, 1.5, `${rev}-f000045.png`],
    ]);
    const [first, second] = r.stills;
    expect(await imageSize(first?.file ?? "")).toEqual([216, 384]);
    // The bar starts at frame 30.
    const red = ([r, g, b]: number[]) => (r ?? 0) > 240 && (g ?? 255) < 20 && (b ?? 255) < 20;
    expect(red(await pixelAt(first?.file ?? "", 108, 370))).toBe(false);
    expect(red(await pixelAt(second?.file ?? "", 108, 370))).toBe(true);
    // Captions are on by default but there is no transcript: reported, not fatal.
    expect(r.issues.map((i) => i.where)).toContain("/decisions/captions");
    // Nothing is left behind next to the stills.
    expect(await readdir(path.dirname(first?.file ?? ""))).toHaveLength(2);
  });

  it("refuses frames outside the edit", async () => {
    await expect(renderStills(dir, [60], { cache, registry })).rejects.toThrow(
      /frame 60 is outside the edit, which has 60 frames/,
    );
    await expect(renderStills(dir, [], { cache, registry })).rejects.toThrow(/at least one/);
  });

  it("lays several annotated frames out on one sheet", async () => {
    const r = await renderContactSheet(dir, { cache, registry, count: 6 });
    expect(path.basename(r.file)).toBe(`contact-sheet-${rev}.jpg`);
    await access(r.file);
    expect(r.frames.map((f) => f.frame)).toEqual([5, 15, 25, 35, 45, 55]);
    expect(r.frames[0]).toEqual({ frame: 5, seconds: 5 / 30, caption: null });
    // Three columns of 320-wide portrait tiles, two rows, with labels and a header.
    expect(await imageSize(r.file)).toEqual([1024, 1346]);
  });

  it("shows the frames asked for, in order", async () => {
    const r = await renderContactSheet(dir, { cache, registry, frames: [40, 10] });
    expect(r.frames.map((f) => f.frame)).toEqual([10, 40]);
    expect(await imageSize(r.file)).toEqual([2 * 320 + 3 * 16, 44 + 569 + 58 + 2 * 16]);
  });

  it("puts layers behind the subject once the matte is analysed", async () => {
    // White subject on the left half of a black frame; the stand-in model mattes by brightness.
    const clip = await makeLavfi(
      path.join(tmp, "subject.mp4"),
      "color=c=black:s=216x384,drawbox=x=0:y=0:w=108:h=384:color=white:t=fill",
    );
    const { dir: d } = await createProject({
      clip,
      look: { skill: { name: "demo", version: "0.1.0" }, theme: "demo/plain" },
      output: { size: [216, 384] },
    });
    await updateProject(
      d,
      [
        { op: "replace", path: "/decisions/captions/enabled", value: false },
        {
          op: "add",
          path: "/layers/-",
          value: {
            id: "wall",
            type: "shape",
            shape: "rect",
            behindSubject: true,
            props: { fill: "#0000FF" },
          },
        },
      ],
      "Put a wall behind the speaker",
    );
    const registryOpts = { cache, registry };

    // Before the matte: the layer is drawn in front, and that is reported.
    await analyseProject(d, ["normalise"], { cache });
    const before = await renderStills(d, [10], registryOpts);
    expect(before.issues.map((i) => i.message).join("\n")).toContain("need the matte analysis");
    const [b1, b2, b3] = await pixelAt(before.stills[0]?.file ?? "", 50, 200);
    expect(b3 > 200 && b1 + b2 < 40).toBe(true);

    await analyseProject(d, ["normalise", "matte"], {
      cache,
      registry: analysersWithBrightnessMatte(),
    });
    const after = await renderStills(d, [10], registryOpts);
    expect(after.issues).toEqual([]);
    const file = after.stills[0]?.file ?? "";
    const [l1, l2, l3] = await pixelAt(file, 50, 200);
    expect(Math.min(l1, l2, l3)).toBeGreaterThan(230);
    const [r1, r2, r3] = await pixelAt(file, 170, 200);
    expect(r3 > 200 && r1 + r2 < 40).toBe(true);
  });
});
