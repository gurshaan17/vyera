import type { AnalyserName, AnalyserRef, Fps, JsonValue, Sha256 } from "@vyera/schema";
import type { AnalysisCache, CacheEntry } from "./cache.js";

/** What an analyser gets when it runs. */
export interface AnalysisContext {
  /** Absolute path of the source clip. */
  source: string;
  sha256: Sha256;
  /** The project timebase. */
  fps: Fps;
  cache: AnalysisCache;
  /** The user's glossary: names and terms transcription should prefer (spec §5.3). */
  glossary?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
  /** The cached output of an analyser this one declared in `needs`. */
  input<T>(name: AnalyserName): CacheEntry<T>;
  /** Progress from 0 to 1, when the analyser can tell. */
  onProgress?: ((fraction: number) => void) | undefined;
}

/**
 * One analyser (spec §6.2). Output is immutable and cached by source, `ref` and `settings`;
 * bump the version in `ref` whenever the output format or meaning changes.
 */
export interface Analyser<T = unknown> {
  name: AnalyserName;
  ref: AnalyserRef;
  /** Analysers whose output this one reads. */
  needs: readonly AnalyserName[];
  /** Settings that change the output (they become part of the cache key). */
  settings?: (ctx: AnalysisContext) => JsonValue;
  /** Produce the output. Files go in `workDir`; refer to them by relative path. */
  run: (ctx: AnalysisContext, workDir: string) => Promise<T>;
}
