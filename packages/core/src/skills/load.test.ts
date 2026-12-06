import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inspectSkill, isSafeSkillPath, loadSkill, SkillError } from "./load.js";

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-skill-"));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const manifest = (over: Record<string, unknown> = {}) => ({
  name: "demo",
  version: "0.1.0",
  engine: ">=0.0 <1",
  description: "A demo skill.",
  inputs: ["talking-head"],
  needs: ["words"],
  themes: ["ink"],
  defaultTheme: "ink",
  license: "Apache-2.0",
  assetLicenses: [{ path: "assets/sfx/", license: "CC0-1.0", source: "made for tests" }],
  ...over,
});

/** Write a skill folder from a map of relative path → content (objects become JSON). */
async function skill(files: Record<string, unknown>, name = "demo"): Promise<string> {
  const dir = path.join(tmp, name);
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

const good = () => ({
  "manifest.json": manifest(),
  "SKILL.md": "# demo\n\nDo the thing.",
  "recipe.json": { cuts: { maxPauseMs: 300 } },
  "themes/ink.json": {
    palette: { ink: "#111111", accent: "#FF7A00" },
    sfx: { impact: { asset: "assets/sfx/impact.wav", gain: -6 } },
  },
  "assets/sfx/impact.wav": "RIFF",
  "assets/.gitkeep": "",
});

describe("loadSkill", () => {
  it("loads a valid skill", async () => {
    const s = await loadSkill(await skill(good()));
    expect(s.manifest.name).toBe("demo");
    expect(s.themes.get("ink")?.palette?.accent).toBe("#FF7A00");
    expect(s.recipe).toEqual({ cuts: { maxPauseMs: 300 } });
    expect(s.instructions).toMatch(/Do the thing/);
  });

  it("reports every problem at once", async () => {
    const files: Record<string, unknown> = {
      ...good(),
      "manifest.json": manifest({
        name: "other",
        engine: ">=9",
        themes: ["ink", "paper"],
        permissions: { network: true },
      }),
      "SKILL.md": "  ",
      "recipe.json": "{ nope",
      "themes/ink.json": {
        sfx: { impact: { asset: "../../etc/passwd" }, whoosh: { asset: "assets/sfx/missing.wav" } },
      },
      "themes/stray.json": {},
      "assets/fonts/Display.ttf": "font",
    };
    const r = await inspectSkill(await skill(files));
    expect(r.skill).toBeUndefined();
    const messages = r.issues.map((i) => `${i.level} ${i.file}: ${i.message}`);
    expect(messages).toEqual([
      expect.stringMatching(
        /error manifest.json: the folder is "demo" but the skill is named "other"/,
      ),
      expect.stringMatching(/error manifest.json: needs engine >=9; this is engine/),
      expect.stringMatching(/error manifest.json: asks for network access/),
      "error SKILL.md: empty",
      expect.stringMatching(/error recipe.json: not valid JSON/),
      expect.stringMatching(
        /error themes\/ink.json: sfx.impact: "..\/..\/etc\/passwd" must be a relative path inside/,
      ),
      "error themes/ink.json: sfx.whoosh: assets/sfx/missing.wav does not exist",
      "error themes/paper.json: listed in the manifest but missing",
      "warning themes/stray.json: not listed in the manifest's themes, so it is ignored",
      "error assets/fonts/Display.ttf: has no licence: add it to assetLicenses in manifest.json",
    ]);
    await expect(loadSkill(path.join(tmp, "demo"))).rejects.toThrow(SkillError);
  });

  it("refuses manifests with unknown keys (no scripts or hooks)", async () => {
    const r = await inspectSkill(
      await skill({ ...good(), "manifest.json": manifest({ scripts: { postinstall: "x" } }) }),
    );
    expect(r.issues[0]?.message).toMatch(/invalid skill manifest/);
  });

  it("explains a missing manifest", async () => {
    await mkdir(path.join(tmp, "empty"));
    expect((await inspectSkill(path.join(tmp, "empty"))).issues).toEqual([
      { level: "error", file: "manifest.json", message: "missing" },
    ]);
  });
});

describe("isSafeSkillPath", () => {
  it.each([
    ["assets/a.wav", true],
    ["assets/sub/a.wav", true],
    ["../a.wav", false],
    ["assets/../../a.wav", false],
    ["/etc/passwd", false],
    ["C:/x", false],
    ["assets\\a.wav", false],
    ["assets//a.wav", false],
    ["", false],
  ])("%s → %s", (p, ok) => expect(isSafeSkillPath(p)).toBe(ok));
});

describe("the repo's own skills", () => {
  const skillsDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../../skills",
  );
  it.each(["base", "backdrop"])("%s loads", async (name) => {
    const s = await loadSkill(path.join(skillsDir, name));
    expect(s.manifest.name).toBe(name);
  });
});
