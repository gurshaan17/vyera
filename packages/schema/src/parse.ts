import { z } from "zod";
import { Project } from "./project.js";
import { AnalysisLock, Revision } from "./revision.js";
import { Recipe, SkillManifest, Theme } from "./skill.js";
import { isSupportedSchemaVersion, SCHEMA_VERSION } from "./version.js";

/**
 * Parsing entry points with readable errors. Agents read these messages, so each issue names
 * the exact path, e.g. `layers[1].id: layer id "a" is already used by layer 0`.
 */

export interface SchemaIssue {
  path: string;
  message: string;
}

export class SchemaError extends Error {
  readonly issues: SchemaIssue[];
  constructor(what: string, issues: SchemaIssue[]) {
    super(
      `invalid ${what}:\n${issues.map((i) => `  ${i.path || "(root)"}: ${i.message}`).join("\n")}`,
    );
    this.name = "SchemaError";
    this.issues = issues;
  }
}

/** `["layers", 1, "id"]` → `layers[1].id` */
export function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`))
    .join("");
}

function parseWith<S extends z.ZodType>(schema: S, input: unknown, what: string): z.infer<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new SchemaError(
    what,
    r.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })),
  );
}

/** Refuse documents written for another schema version before looking at anything else. */
function checkVersion(input: unknown, what: string): void {
  const v = (input as { vyera?: unknown } | null)?.vyera;
  if (typeof v !== "string") {
    throw new SchemaError(what, [{ path: "vyera", message: "missing schema version" }]);
  }
  let ok = false;
  try {
    ok = isSupportedSchemaVersion(v);
  } catch {
    throw new SchemaError(what, [
      { path: "vyera", message: `"${v}" is not a MAJOR.MINOR version` },
    ]);
  }
  if (!ok) {
    throw new SchemaError(what, [
      {
        path: "vyera",
        message: `written for schema ${v}; this engine reads ${SCHEMA_VERSION}. Upgrade or downgrade Vyera to open it.`,
      },
    ]);
  }
}

export function parseProject(input: unknown): Project {
  checkVersion(input, "project");
  return parseWith(Project, input, "project");
}

export function parseRevision(input: unknown): Revision {
  checkVersion(input, "revision");
  return parseWith(Revision, input, "revision");
}

export function parseAnalysisLock(input: unknown): AnalysisLock {
  checkVersion(input, "analysis lock");
  return parseWith(AnalysisLock, input, "analysis lock");
}

export function parseSkillManifest(input: unknown): SkillManifest {
  return parseWith(SkillManifest, input, "skill manifest");
}

export function parseTheme(input: unknown): Theme {
  return parseWith(Theme, input, "theme");
}

export function parseRecipe(input: unknown): Recipe {
  return parseWith(Recipe, input, "recipe");
}

/**
 * JSON Schema (draft 2020-12) for each document, describing the input form (defaults optional).
 * Cross-field rules such as unique layer ids are enforced by the parsers, not by JSON Schema.
 */
export function jsonSchemas(): Record<string, unknown> {
  const opts = { io: "input", unrepresentable: "any" } as const;
  return {
    project: z.toJSONSchema(Project, opts),
    revision: z.toJSONSchema(Revision, opts),
    "analysis-lock": z.toJSONSchema(AnalysisLock, opts),
    "skill-manifest": z.toJSONSchema(SkillManifest, opts),
    theme: z.toJSONSchema(Theme, opts),
    recipe: z.toJSONSchema(Recipe, opts),
  };
}
