import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EngineRange, SkillManifest, Theme } from "./skill.js";

const SKILLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../skills");

const manifest = {
  name: "backdrop",
  version: "0.1.0",
  engine: ">=0.2 <0.3",
  description: "One oversized word behind the speaker on each key phrase, with tight captions.",
  inputs: ["talking-head"],
  needs: ["words", "silence", "matte"],
  themes: ["ink", "daylight"],
  defaultTheme: "ink",
  extends: null,
  permissions: { network: false },
  license: "Apache-2.0",
  assetLicenses: [{ path: "assets/fonts/", license: "OFL-1.1", source: "https://example.org" }],
};

describe("skill manifest", () => {
  it("accepts the spec example", () => {
    expect(SkillManifest.safeParse(manifest).error?.issues ?? []).toEqual([]);
  });

  for (const dir of readdirSync(SKILLS)) {
    it(`accepts skills/${dir}/manifest.json`, () => {
      const json = JSON.parse(readFileSync(path.join(SKILLS, dir, "manifest.json"), "utf8"));
      expect(SkillManifest.safeParse(json).error?.issues ?? []).toEqual([]);
    });
  }

  it("requires the default theme to be listed", () => {
    expect(SkillManifest.safeParse({ ...manifest, defaultTheme: "neon" }).success).toBe(false);
  });

  it("refuses unknown analysers, unknown keys and self-extension", () => {
    expect(SkillManifest.safeParse({ ...manifest, needs: ["vibes"] }).success).toBe(false);
    expect(SkillManifest.safeParse({ ...manifest, homepage: "x" }).success).toBe(false);
    expect(SkillManifest.safeParse({ ...manifest, extends: "backdrop" }).success).toBe(false);
  });

  it("parses engine ranges", () => {
    for (const ok of [">=0.2 <0.3", "^0.2.0", "~1.4", "0.2.1"]) {
      expect(EngineRange.safeParse(ok).success).toBe(true);
    }
    for (const bad of ["latest", ">= 0.2", "0.2 || 0.3"]) {
      expect(EngineRange.safeParse(bad).success).toBe(false);
    }
  });
});

describe("theme", () => {
  it("accepts a data-only theme that extends another", () => {
    const daylight = {
      extends: "backdrop/ink",
      palette: { bg: "#f7f3ea", word: "#1b263b", accent: "#ff7a00" },
      typography: { word: { family: "Inter", weight: 900, case: "upper" } },
      motion: { pop: { duration: 6, easing: "cubic-bezier(0.2, 0, 0, 1)" } },
      captions: { maxWidth: 900, shadow: true },
      sfx: { impact: { asset: "assets/sfx/impact.wav", gain: -3 } },
      music: { calm: [{ asset: "assets/music/calm-1.mp3" }] },
      colour: { saturation: 1.1 },
    };
    expect(Theme.safeParse(daylight).error?.issues ?? []).toEqual([]);
  });

  it("refuses non-colours, unknown sections and code", () => {
    expect(Theme.safeParse({ palette: { bg: "red" } }).success).toBe(false);
    expect(Theme.safeParse({ script: "alert(1)" }).success).toBe(false);
    expect(
      Theme.safeParse({ typography: { word: { family: "Inter", weight: 950 } } }).success,
    ).toBe(false);
  });
});
