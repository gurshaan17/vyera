/**
 * The analysis planner (spec §6.3): skills declare what they need, and the engine runs only
 * those analysers and their dependencies, in dependency order, through the cache.
 */
import type { AnalyserName, Fps, Sha256 } from "@vyera/schema";
import type { AnalysisCache, CacheEntry } from "./cache.js";
import { matteAnalyser } from "./matte.js";
import { normaliseAnalyser } from "./normalise.js";
import { probeAnalyser } from "./probe.js";
import { silenceAnalyser } from "./silence.js";
import type { Analyser, AnalysisContext } from "./types.js";
import { wordsAnalyser } from "./words.js";

export type Registry = ReadonlyMap<AnalyserName, Analyser>;

/** The analysers this engine ships. `beats` and `faces` join as they land. */
export const ANALYSERS: Registry = new Map<AnalyserName, Analyser>(
  [probeAnalyser, normaliseAnalyser, silenceAnalyser, wordsAnalyser, matteAnalyser].map((a) => [
    a.name,
    a as Analyser,
  ]),
);

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

/** The analysers to run for `needs`, dependencies first, each once. */
export function plan(needs: readonly AnalyserName[], registry: Registry = ANALYSERS): Analyser[] {
  const order: Analyser[] = [];
  const state = new Map<AnalyserName, "visiting" | "done">();
  const visit = (name: AnalyserName, chain: AnalyserName[]) => {
    const s = state.get(name);
    if (s === "done") return;
    if (s === "visiting")
      throw new PlanError(`analysers depend on each other: ${[...chain, name].join(" → ")}`);
    const analyser = registry.get(name);
    if (!analyser) {
      const why = chain.length ? ` (needed by ${chain.at(-1)})` : "";
      throw new PlanError(`the "${name}" analyser is not available in this engine yet${why}`);
    }
    state.set(name, "visiting");
    for (const dep of analyser.needs) visit(dep, [...chain, name]);
    state.set(name, "done");
    order.push(analyser);
  };
  for (const n of needs) visit(n, []);
  return order;
}

export interface RunProgress {
  analyser: AnalyserName;
  /** 0 to 1. A cache hit reports 1 straight away. */
  fraction: number;
  cached: boolean;
}

export interface RunOptions {
  source: string;
  sha256: Sha256;
  fps: Fps;
  cache: AnalysisCache;
  glossary?: readonly string[] | undefined;
  needs: readonly AnalyserName[];
  registry?: Registry | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((p: RunProgress) => void) | undefined;
}

export interface AnalysisRun {
  analyser: Analyser;
  entry: CacheEntry<unknown>;
  cached: boolean;
}

/** Run (or fetch from the cache) every analyser `needs` requires. */
export async function runAnalyses(opts: RunOptions): Promise<Map<AnalyserName, AnalysisRun>> {
  const runs = new Map<AnalyserName, AnalysisRun>();
  for (const analyser of plan(opts.needs, opts.registry)) {
    opts.signal?.throwIfAborted();
    const ctx: AnalysisContext = {
      source: opts.source,
      sha256: opts.sha256,
      fps: opts.fps,
      cache: opts.cache,
      glossary: opts.glossary ?? [],
      signal: opts.signal,
      input: <T>(name: AnalyserName) => {
        const run = runs.get(name);
        if (!run || !analyser.needs.includes(name)) {
          throw new PlanError(`${analyser.ref} read "${name}" without declaring it in needs`);
        }
        return run.entry as CacheEntry<T>;
      },
      onProgress: (fraction) =>
        opts.onProgress?.({ analyser: analyser.name, fraction, cached: false }),
    };
    const req = {
      source: opts.sha256,
      ref: analyser.ref,
      settings: analyser.settings?.(ctx) ?? {},
    };
    let cached = true;
    const entry = await opts.cache.getOrBuild(req, (work) => {
      cached = false;
      return analyser.run(ctx, work);
    });
    if (cached) opts.onProgress?.({ analyser: analyser.name, fraction: 1, cached: true });
    runs.set(analyser.name, { analyser, entry, cached });
  }
  return runs;
}
