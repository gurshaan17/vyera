/**
 * Finding installed skills (spec §7, §10). Skills come from the engine's own `skills/` folder
 * (`base`, `backdrop`) and from `~/.vyera/skills`. The engine's skills take precedence: a user
 * folder with the same name is reported as shadowed, so the foundation every skill extends
 * cannot be replaced by accident.
 */
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vyeraHome } from "../runtime/index.js";
import { ENGINE_VERSION } from "../version.js";
import { inspectSkill, MANIFEST_FILE, type Skill, type SkillIssue } from "./load.js";

export type SkillSource = "bundled" | "user" | "extra";

export interface SkillRoot {
  dir: string;
  source: SkillSource;
}

export interface InstalledSkill extends Skill {
  source: SkillSource;
}

export interface SkillProblem {
  dir: string;
  source: SkillSource;
  issues: SkillIssue[];
}

export class SkillNotFoundError extends Error {
  constructor(name: string, known: string[]) {
    super(
      `skill "${name}" is not installed` +
        (known.length ? `; installed skills: ${known.join(", ")}` : ""),
    );
    this.name = "SkillNotFoundError";
  }
}

/** The engine's own skills: `$VYERA_BUNDLED_SKILLS`, or the `skills/` folder shipped with it. */
export function bundledSkillsDir(): string | undefined {
  const env = process.env.VYERA_BUNDLED_SKILLS;
  if (env) return path.resolve(env);
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, "skills");
    if (existsSync(path.join(candidate, "base", MANIFEST_FILE))) return candidate;
    dir = path.dirname(dir);
  }
  return undefined;
}

export function userSkillsDir(): string {
  return path.join(vyeraHome(), "skills");
}

export function defaultSkillRoots(): SkillRoot[] {
  const bundled = bundledSkillsDir();
  return [
    ...(bundled ? [{ dir: bundled, source: "bundled" as const }] : []),
    { dir: userSkillsDir(), source: "user" },
  ];
}

export class SkillRegistry {
  readonly skills = new Map<string, InstalledSkill>();
  /** Skills that failed validation. */
  readonly problems: SkillProblem[] = [];
  /** Valid skills hidden by an earlier root's skill of the same name. */
  readonly shadowed: { name: string; dir: string; by: string }[] = [];
  /** Warnings on skills that loaded. */
  readonly warnings: SkillProblem[] = [];

  get(name: string): InstalledSkill {
    const s = this.skills.get(name);
    if (!s) throw new SkillNotFoundError(name, [...this.skills.keys()].sort());
    return s;
  }

  has(name: string): boolean {
    return this.skills.has(name);
  }

  list(): InstalledSkill[] {
    return [...this.skills.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }
}

/** Load every skill under the roots, in precedence order. */
export async function discoverSkills(
  roots: readonly SkillRoot[] = defaultSkillRoots(),
  engineVersion = ENGINE_VERSION,
): Promise<SkillRegistry> {
  const registry = new SkillRegistry();
  for (const root of roots) {
    const entries = await readdir(root.dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries
      .filter((x) => x.isDirectory() && !x.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = path.join(root.dir, e.name);
      const r = await inspectSkill(dir, engineVersion);
      if (!r.skill) {
        registry.problems.push({ dir, source: root.source, issues: r.issues });
        continue;
      }
      const name = r.skill.manifest.name;
      const existing = registry.skills.get(name);
      if (existing) {
        registry.shadowed.push({ name, dir, by: existing.dir });
        continue;
      }
      registry.skills.set(name, { ...r.skill, source: root.source });
      const warnings = r.issues.filter((i) => i.level === "warning");
      if (warnings.length) registry.warnings.push({ dir, source: root.source, issues: warnings });
    }
  }

  // A skill whose `extends` chain is broken or circular cannot be used. Judge every skill
  // against the full set first, then remove, so the result does not depend on order.
  const broken = new Map<string, string>();
  for (const skill of registry.list()) {
    const name = skill.manifest.name;
    const chain = [name];
    let parent = skill.manifest.extends;
    while (parent) {
      if (chain.includes(parent)) {
        broken.set(name, `extends itself through ${[...chain, parent].join(" → ")}`);
        break;
      }
      const next = registry.skills.get(parent);
      if (!next) {
        broken.set(
          name,
          chain.length === 1
            ? `extends "${parent}", which is not installed`
            : `extends "${skill.manifest.extends}", which cannot be used: "${parent}" is not installed`,
        );
        break;
      }
      chain.push(parent);
      parent = next.manifest.extends;
    }
  }
  for (const [name, message] of broken) {
    const skill = registry.get(name);
    registry.skills.delete(name);
    registry.problems.push({
      dir: skill.dir,
      source: skill.source,
      issues: [{ level: "error", file: MANIFEST_FILE, message }],
    });
  }
  return registry;
}
