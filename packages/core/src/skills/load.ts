/**
 * Loading and validating one skill folder (spec §7.1, §9):
 *
 *   skills/<name>/
 *     manifest.json   required; strict, so it can never declare scripts or hooks
 *     SKILL.md        required; the recipe the agent follows
 *     recipe.json     optional machine-readable defaults
 *     themes/*.json   one per theme listed in the manifest; data only
 *     templates/      web components the renderer loads
 *     assets/         every file covered by an `assetLicenses` entry
 *
 * `inspectSkill` reports every problem at once, so authors fix a skill in one pass;
 * `loadSkill` refuses a skill with any error.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  parseRecipe,
  parseSkillManifest,
  parseTheme,
  type Recipe,
  type SkillManifest,
  type Theme,
} from "@vyera/schema";
import { ENGINE_VERSION } from "../version.js";
import { satisfies } from "./semver.js";

export const MANIFEST_FILE = "manifest.json";
export const INSTRUCTIONS_FILE = "SKILL.md";
export const RECIPE_FILE = "recipe.json";
export const THEMES_DIR = "themes";
export const ASSETS_DIR = "assets";
export const TEMPLATES_DIR = "templates";

export interface Skill {
  /** Absolute path of the skill folder. */
  dir: string;
  manifest: SkillManifest;
  /** Themes as written (unresolved), by name. */
  themes: Map<string, Theme>;
  /** recipe.json, as written (not merged with the skill it extends); null when there is none. */
  recipe: Recipe | null;
  /** SKILL.md. */
  instructions: string;
}

export interface SkillIssue {
  level: "error" | "warning";
  /** Path inside the skill folder the issue is about. */
  file: string;
  message: string;
}

export class SkillError extends Error {
  readonly dir: string;
  readonly issues: SkillIssue[];
  constructor(dir: string, issues: SkillIssue[]) {
    super(
      `skill at ${dir} is not usable:\n${issues.map((i) => `  ${i.file}: ${i.message}`).join("\n")}`,
    );
    this.name = "SkillError";
    this.dir = dir;
    this.issues = issues;
  }
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

/** Every regular file under `dir`, relative and with forward slashes; dotfiles skipped. */
async function filesUnder(dir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await filesUnder(path.join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
}

/** A path a skill may refer to: relative, inside the folder, forward slashes. */
export function isSafeSkillPath(p: string): boolean {
  if (!p || p.includes("\\") || p.startsWith("/") || /^[A-Za-z]:/.test(p)) return false;
  return p.split("/").every((seg) => seg !== ".." && seg !== "");
}

/** Asset paths a theme refers to, with where they appear. */
function themeAssetRefs(theme: Theme): { where: string; asset: string }[] {
  const refs: { where: string; asset: string }[] = [];
  for (const [cue, s] of Object.entries(theme.sfx ?? {}))
    refs.push({ where: `sfx.${cue}`, asset: s.asset });
  for (const [mood, tracks] of Object.entries(theme.music ?? {})) {
    tracks.forEach((t, i) => {
      refs.push({ where: `music.${mood}[${i}]`, asset: t.asset });
    });
  }
  if (theme.colour?.lut) refs.push({ where: "colour.lut", asset: theme.colour.lut });
  for (const [family, file] of Object.entries(theme.fonts ?? {}))
    refs.push({ where: `fonts.${family}`, asset: file });
  return refs;
}

const exists = (p: string) =>
  stat(p).then(
    (s) => s.isFile(),
    () => false,
  );

export interface Inspection {
  dir: string;
  skill?: Skill;
  issues: SkillIssue[];
}

/** Check a skill folder and report every problem found. */
export async function inspectSkill(
  dirIn: string,
  engineVersion = ENGINE_VERSION,
): Promise<Inspection> {
  const dir = path.resolve(dirIn);
  const issues: SkillIssue[] = [];
  const error = (file: string, message: string) => issues.push({ level: "error", file, message });
  const warn = (file: string, message: string) => issues.push({ level: "warning", file, message });

  // Manifest.
  const manifestText = await readText(path.join(dir, MANIFEST_FILE));
  if (manifestText === undefined) {
    error(MANIFEST_FILE, "missing");
    return { dir, issues };
  }
  let manifest: SkillManifest;
  try {
    manifest = parseSkillManifest(JSON.parse(manifestText));
  } catch (e) {
    error(MANIFEST_FILE, (e as Error).message);
    return { dir, issues };
  }
  if (path.basename(dir) !== manifest.name) {
    error(
      MANIFEST_FILE,
      `the folder is "${path.basename(dir)}" but the skill is named "${manifest.name}"`,
    );
  }
  if (!satisfies(engineVersion, manifest.engine)) {
    error(MANIFEST_FILE, `needs engine ${manifest.engine}; this is engine ${engineVersion}`);
  }
  if (manifest.permissions.network) {
    error(MANIFEST_FILE, "asks for network access; templates always run offline (spec §9)");
  }

  // Instructions.
  const instructions = await readText(path.join(dir, INSTRUCTIONS_FILE));
  if (!instructions?.trim())
    error(INSTRUCTIONS_FILE, instructions === undefined ? "missing" : "empty");

  // Recipe.
  let recipe: Recipe | null = null;
  const recipeText = await readText(path.join(dir, RECIPE_FILE));
  if (recipeText !== undefined) {
    let json: unknown;
    try {
      json = JSON.parse(recipeText);
    } catch (e) {
      error(RECIPE_FILE, `not valid JSON: ${(e as Error).message}`);
    }
    if (json !== undefined) {
      try {
        recipe = parseRecipe(json);
      } catch (e) {
        error(RECIPE_FILE, (e as Error).message);
      }
    }
  }

  // Themes.
  const themes = new Map<string, Theme>();
  for (const name of manifest.themes) {
    const file = `${THEMES_DIR}/${name}.json`;
    const text = await readText(path.join(dir, file));
    if (text === undefined) {
      error(file, "listed in the manifest but missing");
      continue;
    }
    try {
      const theme = parseTheme(JSON.parse(text));
      if (theme.extends === `${manifest.name}/${name}`) error(file, "a theme cannot extend itself");
      for (const ref of themeAssetRefs(theme)) {
        if (!isSafeSkillPath(ref.asset)) {
          error(file, `${ref.where}: "${ref.asset}" must be a relative path inside the skill`);
        } else if (!(await exists(path.join(dir, ref.asset)))) {
          error(file, `${ref.where}: ${ref.asset} does not exist`);
        }
      }
      themes.set(name, theme);
    } catch (e) {
      error(file, (e as Error).message);
    }
  }
  for (const f of await filesUnder(path.join(dir, THEMES_DIR))) {
    const name = f.replace(/\.json$/, "");
    if (f.endsWith(".json") && !manifest.themes.includes(name)) {
      warn(`${THEMES_DIR}/${f}`, "not listed in the manifest's themes, so it is ignored");
    }
  }

  // Asset licences (spec §20: every asset carries licence metadata).
  for (const lic of manifest.assetLicenses) {
    if (!isSafeSkillPath(lic.path.replace(/\/$/, ""))) {
      error(
        MANIFEST_FILE,
        `assetLicenses path "${lic.path}" must be relative and inside the skill`,
      );
    }
  }
  const covered = (file: string) =>
    manifest.assetLicenses.some((l) =>
      l.path.endsWith("/") ? file.startsWith(l.path) : file === l.path,
    );
  for (const f of await filesUnder(path.join(dir, ASSETS_DIR))) {
    const rel = `${ASSETS_DIR}/${f}`;
    if (!covered(rel)) error(rel, "has no licence: add it to assetLicenses in manifest.json");
  }

  const ok = !issues.some((i) => i.level === "error");
  return ok
    ? { dir, issues, skill: { dir, manifest, themes, recipe, instructions: instructions ?? "" } }
    : { dir, issues };
}

/** Load a skill, refusing it if it has any error. */
export async function loadSkill(dir: string, engineVersion = ENGINE_VERSION): Promise<Skill> {
  const result = await inspectSkill(dir, engineVersion);
  if (!result.skill)
    throw new SkillError(
      result.dir,
      result.issues.filter((i) => i.level === "error"),
    );
  return result.skill;
}
