/**
 * Resolving a look into one theme (spec §7.3):
 *
 * 1. Follow the theme's parents. A theme's parent is its `extends` (`skill/theme`); when it
 *    has none, it is the default theme of the skill its skill extends (usually `base`), and an
 *    explicit `"extends": null` stops inheritance.
 * 2. Deep-merge from the root down, the child winning. Objects merge; arrays and scalars are
 *    replaced.
 * 3. Apply the project's dotted-path overrides, then validate the result.
 *
 * Asset paths in a theme are relative to the skill that defined them, so they are rewritten
 * to `asset:<skill>/<path>` before merging; `resolveAsset` turns those into files, refusing
 * anything that would leave the skill folder.
 */
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { type JsonValue, type Look, parseTheme, type Theme } from "@vyera/schema";
import { isSafeSkillPath } from "./load.js";
import type { SkillRegistry } from "./registry.js";

export class ThemeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThemeError";
  }
}

export interface ResolvedTheme {
  /** The theme asked for, `skill/theme`. */
  ref: string;
  /** Every theme merged, root first. */
  chain: string[];
  /** The merged theme, asset paths as `asset:<skill>/<path>`. */
  theme: Theme;
}

type Obj = { [key: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep merge; `over` wins. Neither input is changed. */
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return structuredClone(over === undefined ? base : over) as T;
  const out: Obj = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    const merged = Object.hasOwn(out, k) ? deepMerge(out[k], v) : structuredClone(v);
    Object.defineProperty(out, k, {
      value: merged,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out as T;
}

/** Set `value` at a dotted path such as `palette.accent`, creating objects on the way. */
export function setDotted(target: Obj, dotted: string, value: JsonValue): void {
  const keys = dotted.split(".");
  let node = target;
  keys.forEach((key, i) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new ThemeError(`override "${dotted}" uses a reserved key`);
    }
    if (i === keys.length - 1) {
      node[key] = structuredClone(value);
      return;
    }
    if (!isObj(node[key])) {
      if (node[key] !== undefined) {
        throw new ThemeError(
          `override "${dotted}": "${keys.slice(0, i + 1).join(".")}" is not an object`,
        );
      }
      node[key] = {};
    }
    node = node[key] as Obj;
  });
}

function parseRef(ref: string): { skill: string; name: string } {
  const m = /^([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)$/.exec(ref);
  if (!m) throw new ThemeError(`"${ref}" is not a theme reference; expected <skill>/<theme>`);
  return { skill: m[1] as string, name: m[2] as string };
}

/** A theme with its asset paths made absolute to its skill. */
function withAssetRefs(theme: Theme, skill: string): Theme {
  const ref = (p: string) => (p.startsWith("asset:") ? p : `asset:${skill}/${p}`);
  const t = structuredClone(theme);
  for (const s of Object.values(t.sfx ?? {})) s.asset = ref(s.asset);
  for (const tracks of Object.values(t.music ?? {})) for (const s of tracks) s.asset = ref(s.asset);
  if (t.colour?.lut) t.colour.lut = ref(t.colour.lut);
  for (const family of Object.keys(t.fonts ?? {})) {
    const fonts = t.fonts as { [family: string]: string };
    fonts[family] = ref(fonts[family] as string);
  }
  return t;
}

function lookup(registry: SkillRegistry, ref: string): { theme: Theme; parent: string | null } {
  const { skill: skillName, name } = parseRef(ref);
  if (!registry.has(skillName))
    throw new ThemeError(`theme ${ref}: skill "${skillName}" is not installed`);
  const skill = registry.get(skillName);
  const theme = skill.themes.get(name);
  if (!theme) {
    const known = [...skill.themes.keys()].map((t) => `${skillName}/${t}`);
    throw new ThemeError(
      `skill "${skillName}" has no theme "${name}"` +
        (known.length ? `; its themes: ${known.join(", ")}` : ""),
    );
  }
  let parent: string | null = null;
  if (theme.extends !== undefined) parent = theme.extends;
  else if (skill.manifest.extends) {
    const base = registry.get(skill.manifest.extends);
    if (base.manifest.defaultTheme) parent = `${base.manifest.name}/${base.manifest.defaultTheme}`;
  }
  return { theme: withAssetRefs(theme, skillName), parent };
}

/** Resolve a theme and everything it inherits. */
export function resolveTheme(ref: string, registry: SkillRegistry): ResolvedTheme {
  const chain: { ref: string; theme: Theme }[] = [];
  let current: string | null = ref;
  while (current) {
    if (chain.some((c) => c.ref === current)) {
      throw new ThemeError(
        `themes extend each other: ${[...chain.map((c) => c.ref), current].reverse().join(" → ")}`,
      );
    }
    const { theme, parent } = lookup(registry, current);
    chain.unshift({ ref: current, theme });
    current = parent;
  }
  let merged: Theme = {};
  for (const c of chain) merged = deepMerge(merged, c.theme);
  for (const [name, style] of Object.entries(merged.typography ?? {})) {
    if (!style.family) {
      throw new ThemeError(
        `${ref}: typography.${name} has no font family, here or in a parent theme`,
      );
    }
  }
  delete merged.extends;
  merged.description = chain.at(-1)?.theme.description;
  if (merged.description === undefined) delete merged.description;
  return { ref, chain: chain.map((c) => c.ref), theme: merged };
}

/** Resolve a project's look: its theme plus its overrides. */
export function resolveLook(
  look: Pick<Look, "theme" | "overrides">,
  registry: SkillRegistry,
): ResolvedTheme {
  const resolved = resolveTheme(look.theme, registry);
  const overrides = Object.entries(look.overrides ?? {});
  if (overrides.length === 0) return resolved;
  const theme = structuredClone(resolved.theme) as Obj;
  for (const [dotted, value] of overrides) setDotted(theme, dotted, value);
  try {
    return { ...resolved, theme: parseTheme(theme) };
  } catch (e) {
    throw new ThemeError(`the look's overrides make an invalid theme: ${(e as Error).message}`);
  }
}

/** The file an `asset:<skill>/<path>` reference names, checked to be inside that skill. */
export async function resolveAsset(ref: string, registry: SkillRegistry): Promise<string> {
  const m = /^asset:([a-z][a-z0-9-]*)\/(.+)$/.exec(ref);
  if (!m) throw new ThemeError(`"${ref}" is not an asset reference; expected asset:<skill>/<path>`);
  const [, skillName, rel] = m as unknown as [string, string, string];
  if (!isSafeSkillPath(rel)) throw new ThemeError(`asset ${ref} points outside its skill`);
  const skill = registry.get(skillName);
  const root = await realpath(skill.dir);
  let file: string;
  try {
    file = await realpath(path.join(skill.dir, rel));
  } catch {
    throw new ThemeError(`asset ${ref} does not exist`);
  }
  // A symlink inside the skill must not lead out of it.
  if (!file.startsWith(root + path.sep))
    throw new ThemeError(`asset ${ref} points outside its skill`);
  if (!(await stat(file)).isFile()) throw new ThemeError(`asset ${ref} is not a file`);
  return file;
}
