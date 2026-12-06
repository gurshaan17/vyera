import { z } from "zod";

/**
 * Small building blocks shared by every schema in this package.
 */

/** A stable identifier: lowercase letters, digits and dashes, starting with a letter. */
export const Id = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{0,63}$/,
    "use lowercase letters, digits and dashes, starting with a letter",
  );
export type Id = z.infer<typeof Id>;

/** A lowercase slug, used for names of skills, themes, platforms, cues and moods. */
export const Slug = Id;
export type Slug = z.infer<typeof Slug>;

/**
 * Who produced an item. Re-running a skill regenerates only `skill`-origin items, so edits the
 * user asked for survive (spec §6.2).
 */
export const Origin = z.enum(["skill", "user"]);
export type Origin = z.infer<typeof Origin>;

/** A lowercase hex SHA-256 digest. */
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, "expected a lowercase hex SHA-256");
export type Sha256 = z.infer<typeof Sha256>;

/** A semantic version, `MAJOR.MINOR.PATCH` with optional pre-release and build parts. */
export const SemVer = z
  .string()
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    "expected a semantic version such as 0.1.0",
  );
export type SemVer = z.infer<typeof SemVer>;

/** A `#rrggbb` or `#rrggbbaa` colour. */
export const HexColour = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "expected #rrggbb or #rrggbbaa");
export type HexColour = z.infer<typeof HexColour>;

/** What kind of footage a clip is. Skills declare which kinds they accept (spec §5.3). */
export const InputKind = z.enum(["talking-head", "screen-recording", "podcast", "faceless"]);
export type InputKind = z.infer<typeof InputKind>;

/** The analysers the engine knows (spec §6.2). */
export const AnalyserName = z.enum([
  "probe",
  "normalise",
  "words",
  "silence",
  "beats",
  "matte",
  "faces",
]);
export type AnalyserName = z.infer<typeof AnalyserName>;

/**
 * A reference to one analyser implementation and its output version, e.g. `words@1` or
 * `matte-rvm@1`. A new version means a new cache entry.
 */
export const AnalyserRef = z
  .string()
  .regex(/^[a-z][a-z0-9-]*@[1-9]\d*$/, "expected <analyser>@<version>, e.g. words@1");
export type AnalyserRef = z.infer<typeof AnalyserRef>;

/** A namespaced reference into a skill, `skill/name`, e.g. `backdrop/ink` or `backdrop/big-word`. */
export const SkillRef = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/, "expected <skill>/<name>, e.g. backdrop/ink");
export type SkillRef = z.infer<typeof SkillRef>;

/** Any JSON value. Used for template props and theme overrides. */
export const JsonValue = z.json();
export type JsonValue = z.infer<typeof JsonValue>;
