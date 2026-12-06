/**
 * Analysing a project: run what it needs, then record exactly which analyser outputs it was
 * built from, in `analysis.lock.json` (cache keys, for reproducibility) and in the project's
 * `analysis` refs (as a revision, so history shows when analysis changed).
 */
import { access } from "node:fs/promises";
import path from "node:path";
import {
  type AnalyserName,
  type AnalysisLock,
  type Patch,
  parseAnalysisLock,
  SCHEMA_VERSION,
} from "@vyera/schema";
import { type LoadedProject, loadProject, ProjectError, sourcePath } from "../project/folder.js";
import { readJson, sha256File, withLock, writeJsonAtomic } from "../project/io.js";
import { updateProject } from "../project/revisions.js";
import { ENGINE_VERSION } from "../version.js";
import { AnalysisCache } from "./cache.js";
import { readGlossary } from "./glossary.js";
import { type AnalysisRun, type Registry, type RunProgress, runAnalyses } from "./planner.js";

export const ANALYSIS_LOCK_FILE = "analysis.lock.json";

export interface AnalyseOptions {
  cache?: AnalysisCache | undefined;
  registry?: Registry | undefined;
  /** Defaults to `~/.vyera/glossary.txt`. */
  glossary?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((p: RunProgress) => void) | undefined;
}

export interface AnalyseResult {
  project: LoadedProject;
  runs: Map<AnalyserName, AnalysisRun>;
  lock: AnalysisLock;
}

/** The project's analysis lock, or undefined if it has never been analysed. */
export async function readAnalysisLock(dir: string): Promise<AnalysisLock | undefined> {
  const file = path.join(dir, ANALYSIS_LOCK_FILE);
  const present = await access(file).then(
    () => true,
    () => false,
  );
  return present ? parseAnalysisLock(await readJson(file)) : undefined;
}

/** Run the analysers a project needs and record them. Refuses if the source clip changed. */
export async function analyseProject(
  dir: string,
  needs: readonly AnalyserName[],
  opts: AnalyseOptions = {},
): Promise<AnalyseResult> {
  const loaded = await loadProject(dir);
  const clip = sourcePath(loaded);
  const exists = await access(clip).then(
    () => true,
    () => false,
  );
  if (!exists) throw new ProjectError(`the source clip is missing: ${clip}`);
  const sha256 = await sha256File(clip);
  if (sha256 !== loaded.project.source.sha256) {
    throw new ProjectError(
      `the source clip changed since the project was made (${clip}); its analysis and cuts no longer match`,
    );
  }

  const runs = await runAnalyses({
    source: clip,
    sha256,
    fps: loaded.project.timebase.fps,
    cache: opts.cache ?? new AnalysisCache(),
    glossary: opts.glossary ?? (await readGlossary()),
    needs,
    registry: opts.registry,
    signal: opts.signal,
    onProgress: opts.onProgress,
  });

  const lock = await withLock(loaded.dir, async () => {
    const previous = await readAnalysisLock(loaded.dir);
    const next: AnalysisLock = parseAnalysisLock({
      vyera: SCHEMA_VERSION,
      engine: ENGINE_VERSION,
      source: sha256,
      analysers: {
        ...(previous?.source === sha256 ? previous.analysers : {}),
        ...Object.fromEntries(
          [...runs].map(([name, r]) => [name, { ref: r.analyser.ref, cacheKey: r.entry.key }]),
        ),
      },
    });
    await writeJsonAtomic(path.join(loaded.dir, ANALYSIS_LOCK_FILE), next);
    return next;
  });

  const patch: Patch = [...runs]
    .filter(([name, r]) => loaded.project.analysis[name] !== r.analyser.ref)
    .map(([name, r]) => ({ op: "add", path: `/analysis/${name}`, value: r.analyser.ref }));
  const project =
    patch.length === 0
      ? await loadProject(loaded.dir)
      : await updateProject(loaded.dir, patch, `Analyse: ${[...runs.keys()].join(", ")}`, {
          author: "engine",
        });
  return { project, runs, lock };
}

/** Absolute path of a file an analyser kept in its cache entry. */
export function analysisFile(run: AnalysisRun, relative: string): string {
  return path.join(run.entry.dir, relative);
}
