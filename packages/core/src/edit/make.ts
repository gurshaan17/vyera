/**
 * `vyera_make` (spec §6.7): a clip and a skill in, a finished first edit out. Creates the
 * project, runs the analysis the skill needs, applies the skill's default recipe as one
 * revision, and renders a contact sheet to check it by. Everything after that is revisions.
 */
import type { AnalyserName, JsonValue, Output, Patch } from "@vyera/schema";
import type { AnalysisCache } from "../analysis/cache.js";
import type { NormaliseResult } from "../analysis/normalise.js";
import type { RunProgress } from "../analysis/planner.js";
import { analyseProject } from "../analysis/project.js";
import type { SilenceResult } from "../analysis/silence.js";
import type { WordsResult } from "../analysis/words.js";
import type { SceneIssue } from "../compose/scene.js";
import { createProject } from "../project/folder.js";
import { updateProject } from "../project/revisions.js";
import { renderContactSheet } from "../render/stills.js";
import type { Chrome } from "../runtime/chrome.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { frameToSeconds } from "../timeline/index.js";
import { autoCuts, pickEmphasis, placeCamera, resolveRecipe } from "./auto.js";

export class MakeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MakeError";
  }
}

export interface MakeOptions {
  /** Project folder; `<clip name>.vyera` next to the clip by default. */
  dir?: string | undefined;
  /** `skill/theme`; the skill's default theme (or its parent's) when omitted. */
  theme?: string | undefined;
  output?: Partial<Output> | undefined;
  /** Render a contact sheet of the result (default true). */
  contactSheet?: boolean | undefined;
  cache?: AnalysisCache | undefined;
  registry?: SkillRegistry | undefined;
  chrome?: Chrome | undefined;
  signal?: AbortSignal | undefined;
  onProgress?:
    | ((p: { stage: "analyse" | "edit" | "contact-sheet"; detail?: RunProgress }) => void)
    | undefined;
}

export interface MakeResult {
  dir: string;
  revision: number;
  theme: string;
  /** Length of the clip and of the edit, in seconds. */
  seconds: { source: number; edit: number };
  /** Keep ranges the cuts left. */
  keeps: number;
  emphasis: { word: number; text: string; seconds: number }[];
  camera: number;
  layers: string[];
  contactSheet: string | null;
  issues: SceneIssue[];
}

/** The skill's default theme, or that of the nearest skill it extends that has one. */
export function defaultTheme(skill: string, registry: SkillRegistry): string {
  const seen = new Set<string>();
  for (let name: string | null = skill; name && !seen.has(name); ) {
    seen.add(name);
    const s = registry.get(name);
    if (s.manifest.defaultTheme) return `${name}/${s.manifest.defaultTheme}`;
    name = s.manifest.extends;
  }
  throw new MakeError(`skill "${skill}" has no theme, and nor does any skill it extends`);
}

/** Every analyser the skill and the skills it extends need. */
export function skillNeeds(skill: string, registry: SkillRegistry): AnalyserName[] {
  const needs = new Set<AnalyserName>(["normalise"]);
  const seen = new Set<string>();
  for (let name: string | null = skill; name && !seen.has(name); ) {
    seen.add(name);
    const s = registry.get(name);
    for (const n of s.manifest.needs) needs.add(n);
    name = s.manifest.extends;
  }
  return [...needs];
}

export async function makeProject(
  clip: string,
  skill: string,
  opts: MakeOptions = {},
): Promise<MakeResult> {
  const registry = opts.registry ?? (await discoverSkills());
  if (!registry.has(skill)) {
    const known = [...registry.skills.keys()].join(", ");
    throw new MakeError(`skill "${skill}" is not installed${known ? `; installed: ${known}` : ""}`);
  }
  const manifest = registry.get(skill).manifest;
  const theme = opts.theme ?? defaultTheme(skill, registry);

  const { dir } = await createProject({
    clip,
    ...(opts.dir ? { dir: opts.dir } : {}),
    ...(opts.output ? { output: opts.output } : {}),
    look: { skill: { name: skill, version: manifest.version }, theme },
  });

  opts.onProgress?.({ stage: "analyse" });
  const analysed = await analyseProject(dir, skillNeeds(skill, registry), {
    cache: opts.cache,
    signal: opts.signal,
    onProgress: (detail) => opts.onProgress?.({ stage: "analyse", detail }),
  });
  const result = <T>(name: AnalyserName) => analysed.runs.get(name)?.entry.result as T | undefined;
  const norm = result<NormaliseResult>("normalise") as NormaliseResult;
  const words = result<WordsResult>("words")?.words ?? [];
  const speech = result<SilenceResult>("silence")?.speech ?? null;
  const fps = analysed.project.project.timebase.fps;

  opts.onProgress?.({ stage: "edit" });
  const recipe = resolveRecipe(skill, registry);
  const keeps = autoCuts(words, speech, norm.frames, fps, recipe.cuts);
  const emphasis = pickEmphasis(
    words,
    keeps,
    norm.frames,
    fps,
    recipe.emphasis,
    recipe.cuts.fillers,
  );
  const camera = placeCamera(emphasis, fps, recipe.camera);
  const layers = recipe.layers.map((l) => ({ origin: "skill", ...l }));
  const patch: Patch = [
    { op: "replace", path: "/decisions/cuts", value: keeps },
    {
      op: "replace",
      path: "/decisions/emphasis",
      value: emphasis.map(({ word, strength, origin }) => ({ word, strength, origin })),
    },
    { op: "replace", path: "/decisions/camera", value: camera as unknown as JsonValue },
    ...layers.map((value) => ({ op: "add" as const, path: "/layers/-", value })),
  ];
  const made = await updateProject(dir, patch, `${skill}: default edit`, { author: "skill" });
  const editFrames = keeps.reduce((n, k) => n + (k.to - k.from), 0) || norm.frames;

  let contactSheet: string | null = null;
  let issues: SceneIssue[] = [];
  if (opts.contactSheet !== false) {
    opts.onProgress?.({ stage: "contact-sheet" });
    const sheet = await renderContactSheet(dir, {
      registry,
      ...(opts.cache ? { cache: opts.cache } : {}),
      ...(opts.chrome ? { chrome: opts.chrome } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    contactSheet = sheet.file;
    issues = sheet.issues;
  }

  return {
    dir: made.dir,
    revision: made.revision.number,
    theme,
    seconds: {
      source: frameToSeconds(norm.frames, fps),
      edit: frameToSeconds(editFrames, fps),
    },
    keeps: keeps.length,
    emphasis: emphasis.map((e) => ({
      word: e.word,
      text: e.text,
      seconds: frameToSeconds(e.at, fps),
    })),
    camera: camera.length,
    layers: recipe.layers.map((l) => String(l.id)),
    contactSheet,
    issues,
  };
}
