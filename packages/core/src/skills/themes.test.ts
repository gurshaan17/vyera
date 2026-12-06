import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverSkills, type SkillRegistry } from "./registry.js";
import {
  deepMerge,
  resolveAsset,
  resolveLook,
  resolveTheme,
  setDotted,
  ThemeError,
} from "./themes.js";

let tmp: string;
let reg: SkillRegistry;

async function write(rel: string, content: unknown) {
  const file = path.join(tmp, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof content === "string" ? content : JSON.stringify(content));
}

async function skill(name: string, over: Record<string, unknown>, themes: Record<string, unknown>) {
  await write(`${name}/manifest.json`, {
    name,
    version: "0.1.0",
    engine: ">=0.0",
    description: name,
    inputs: ["talking-head"],
    license: "Apache-2.0",
    themes: Object.keys(themes),
    assetLicenses: [{ path: "assets/", license: "CC0-1.0", source: "tests" }],
    ...over,
  });
  await write(`${name}/SKILL.md`, `# ${name}`);
  for (const [t, body] of Object.entries(themes)) await write(`${name}/themes/${t}.json`, body);
}

beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-themes-"));
  await write("base/assets/click.wav", "RIFF");
  await skill(
    "base",
    { defaultTheme: "plain" },
    {
      plain: {
        palette: { ink: "#000000", paper: "#FFFFFF", accent: "#0000FF" },
        typography: { captions: { family: "Inter", weight: 700, size: 64 } },
        sfx: { click: { asset: "assets/click.wav" } },
        captions: { position: "lower", stroke: [0, 2] },
      },
    },
  );
  await write("backdrop/assets/impact.wav", "RIFF");
  await skill(
    "backdrop",
    { extends: "base", defaultTheme: "ink" },
    {
      ink: {
        description: "Dark",
        palette: { paper: "#111111", accent: "#FF7A00" },
        typography: { captions: { size: 72 } },
        sfx: { impact: { asset: "assets/impact.wav", gain: -6 } },
        captions: { stroke: [1] },
      },
      daylight: { extends: "backdrop/ink", palette: { paper: "#FAFAF7" } },
      bare: { extends: null, palette: { ink: "#222222" } },
      nofont: { typography: { title: { size: 120 } } },
      loop: { extends: "backdrop/loop2" },
      loop2: { extends: "backdrop/loop" },
    },
  );
  reg = await discoverSkills([{ dir: tmp, source: "extra" }]);
});
afterAll(() => rm(tmp, { recursive: true, force: true }));

describe("deepMerge and setDotted", () => {
  it("merges objects, replaces arrays and leaves inputs alone", () => {
    const a = { x: { y: 1, z: [1, 2] }, k: 1 };
    const b = { x: { z: [3] }, n: { m: 1 } };
    expect(deepMerge(a, b)).toEqual({ x: { y: 1, z: [3] }, k: 1, n: { m: 1 } });
    expect(a).toEqual({ x: { y: 1, z: [1, 2] }, k: 1 });
  });

  it("refuses prototype keys and paths through scalars", () => {
    const o: Record<string, unknown> = { palette: "x" };
    expect(() => setDotted(o, "__proto__.polluted", 1)).toThrow(/reserved/);
    expect(() => setDotted(o, "palette.accent", 1)).toThrow(/not an object/);
    setDotted(o, "motion.pop.duration", 8);
    expect(o.motion).toEqual({ pop: { duration: 8 } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("resolveTheme", () => {
  it("inherits the base skill's default theme", () => {
    const r = resolveTheme("backdrop/ink", reg);
    expect(r.chain).toEqual(["base/plain", "backdrop/ink"]);
    expect(r.theme).toEqual({
      description: "Dark",
      palette: { ink: "#000000", paper: "#111111", accent: "#FF7A00" },
      typography: { captions: { family: "Inter", weight: 700, size: 72 } },
      sfx: {
        click: { asset: "asset:base/assets/click.wav" },
        impact: { asset: "asset:backdrop/assets/impact.wav", gain: -6 },
      },
      captions: { position: "lower", stroke: [1] },
    });
  });

  it("follows explicit extends, and stops at null", () => {
    expect(resolveTheme("backdrop/daylight", reg).chain).toEqual([
      "base/plain",
      "backdrop/ink",
      "backdrop/daylight",
    ]);
    expect(resolveTheme("backdrop/daylight", reg).theme.palette?.paper).toBe("#FAFAF7");
    expect(resolveTheme("backdrop/bare", reg)).toEqual({
      ref: "backdrop/bare",
      chain: ["backdrop/bare"],
      theme: { palette: { ink: "#222222" } },
    });
  });

  it("explains bad references and cycles", () => {
    expect(() => resolveTheme("backdrop/neon", reg)).toThrow(
      /no theme "neon"; its themes: backdrop\/ink/,
    );
    expect(() => resolveTheme("nope/ink", reg)).toThrow(/skill "nope" is not installed/);
    expect(() => resolveTheme("ink", reg)).toThrow(/expected <skill>\/<theme>/);
    expect(() => resolveTheme("backdrop/loop", reg)).toThrow(/extend each other/);
    expect(() => resolveTheme("backdrop/nofont", reg)).toThrow(
      /typography.title has no font family/,
    );
  });
});

describe("resolveLook", () => {
  it("applies overrides last and validates them", () => {
    const r = resolveLook(
      {
        theme: "backdrop/ink",
        overrides: { "palette.accent": "#00FF00", "motion.pop.duration": 6 },
      },
      reg,
    );
    expect(r.theme.palette?.accent).toBe("#00FF00");
    expect(r.theme.motion).toEqual({ pop: { duration: 6 } });
    expect(() =>
      resolveLook({ theme: "backdrop/ink", overrides: { "palette.accent": "orange" } }, reg),
    ).toThrow(ThemeError);
    expect(() =>
      resolveLook({ theme: "backdrop/ink", overrides: { "palette.accent": "orange" } }, reg),
    ).toThrow(/palette.accent/);
  });
});

describe("resolveAsset", () => {
  it("finds files inside the skill only", async () => {
    expect(await resolveAsset("asset:backdrop/assets/impact.wav", reg)).toBe(
      await realpath(path.join(tmp, "backdrop", "assets", "impact.wav")),
    );
    await expect(resolveAsset("asset:backdrop/../base/assets/click.wav", reg)).rejects.toThrow(
      /outside its skill/,
    );
    await expect(resolveAsset("asset:backdrop/assets/none.wav", reg)).rejects.toThrow(
      /does not exist/,
    );
    await expect(resolveAsset("assets/impact.wav", reg)).rejects.toThrow(/not an asset reference/);
  });

  // Creating symlinks needs extra privileges on Windows.
  it.skipIf(process.platform === "win32")(
    "refuses a symlink that leads out of the skill",
    async () => {
      await write("secret.txt", "secret");
      await symlink(path.join(tmp, "secret.txt"), path.join(tmp, "backdrop/assets/link.wav"));
      await expect(resolveAsset("asset:backdrop/assets/link.wav", reg)).rejects.toThrow(
        /outside its skill/,
      );
    },
  );
});
