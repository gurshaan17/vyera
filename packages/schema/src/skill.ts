import { z } from "zod";
import { AnalyserName, HexColour, InputKind, JsonValue, SemVer, SkillRef, Slug } from "./common.js";

/**
 * Skill manifests and themes (spec §7).
 *
 *   skills/<name>/manifest.json      identity, engine range, needs, inputs, permissions, licences
 *   skills/<name>/themes/<theme>.json   data-only look: palette, type, motion, captions, sound
 */

/**
 * An engine version range: space-separated comparators, e.g. `>=0.2 <0.3` or `^0.2.0`.
 * Kept to the subset the engine resolves itself, so no range library is needed.
 */
export const EngineRange = z
  .string()
  .regex(
    /^(?:(?:>=|<=|>|<|=|\^|~)?\d+(?:\.\d+){0,2})(?: +(?:>=|<=|>|<|=|\^|~)?\d+(?:\.\d+){0,2})*$/,
    "expected a version range such as >=0.2 <0.3",
  );
export type EngineRange = z.infer<typeof EngineRange>;

export const AssetLicense = z.object({
  /** Path inside the skill folder; a trailing slash covers a whole folder. */
  path: z.string().min(1),
  /** SPDX identifier, e.g. `OFL-1.1` or `CC0-1.0`. */
  license: z.string().min(1),
  /** Where the asset came from. */
  source: z.string().min(1),
});
export type AssetLicense = z.infer<typeof AssetLicense>;

export const SkillManifest = z
  .object({
    name: Slug,
    version: SemVer,
    engine: EngineRange,
    description: z.string().min(1).max(280),
    inputs: z.array(InputKind).min(1),
    needs: z.array(AnalyserName).default([]),
    themes: z.array(Slug).default([]),
    defaultTheme: Slug.nullable().default(null),
    /** Another skill this one builds on, usually `base`. */
    extends: Slug.nullable().default(null),
    permissions: z
      .object({ network: z.boolean().default(false) })
      .strict()
      .default({ network: false }),
    /** SPDX identifier for the skill's code and recipe. */
    license: z.string().min(1),
    assetLicenses: z.array(AssetLicense).default([]),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.defaultTheme !== null && !m.themes.includes(m.defaultTheme)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultTheme"],
        message: `default theme "${m.defaultTheme}" is not listed in themes`,
      });
    }
    if (m.extends === m.name) {
      ctx.addIssue({ code: "custom", path: ["extends"], message: "a skill cannot extend itself" });
    }
  });
export type SkillManifest = z.infer<typeof SkillManifest>;

export const TypeStyle = z
  .object({
    /** Font family. May be left to a parent theme, but a resolved theme always has one. */
    family: z.string().min(1).optional(),
    weight: z.number().int().min(100).max(900).optional(),
    /** Size in pixels at the 1080-wide reference frame. */
    size: z.number().positive().optional(),
    letterSpacing: z.number().optional(),
    lineHeight: z.number().positive().optional(),
    case: z.enum(["as-is", "upper", "lower", "title"]).optional(),
  })
  .strict();
export type TypeStyle = z.infer<typeof TypeStyle>;

export const Motion = z
  .object({
    /** Duration in frames at 30 fps; the engine scales to the project timebase. */
    duration: z.number().int().positive().optional(),
    /** CSS easing, e.g. `cubic-bezier(0.2, 0, 0, 1)` or `linear`. */
    easing: z.string().min(1).optional(),
  })
  .strict();
export type Motion = z.infer<typeof Motion>;

export const SoundAsset = z
  .object({
    /** Path inside the skill folder. */
    asset: z.string().min(1),
    gain: z.number().min(-60).max(12).optional(),
  })
  .strict();
export type SoundAsset = z.infer<typeof SoundAsset>;

/**
 * A theme is data only (spec §7.3). Themes may extend another theme; resolution is a deep merge
 * with the child winning. Unknown top-level keys are refused, so typos fail loudly.
 */
export const Theme = z
  .object({
    /** `skill/theme` this theme builds on, e.g. `backdrop/ink`. */
    extends: SkillRef.nullable().optional(),
    description: z.string().max(280).optional(),
    palette: z.record(Slug, HexColour).optional(),
    /**
     * Font files the theme's typography uses: family name → font file inside the skill, e.g.
     * `{ "Anton": "assets/fonts/Anton-Regular.ttf" }`. Loaded into every render page.
     */
    fonts: z
      .record(
        z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/, "expected a plain font family name"),
        z.string().min(1),
      )
      .optional(),
    typography: z.record(Slug, TypeStyle).optional(),
    motion: z.record(Slug, Motion).optional(),
    /** Caption styling read by the skill's caption template. */
    captions: z.record(z.string(), JsonValue).optional(),
    /** Sound palette: cue name → asset. */
    sfx: z.record(Slug, SoundAsset).optional(),
    /** Music palette: mood → candidate tracks. */
    music: z.record(Slug, z.array(SoundAsset).min(1)).optional(),
    /** Colour treatment applied to the subject, e.g. a LUT file and saturation. */
    colour: z
      .object({
        lut: z.string().min(1).optional(),
        saturation: z.number().min(0).max(2).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Theme = z.infer<typeof Theme>;
