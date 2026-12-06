/** The analysis layer (spec §6.2, §6.3). */
export {
  AnalysisCache,
  type CacheEntry,
  type CacheRequest,
  cacheKey,
  canonicalJson,
} from "./cache.js";
export {
  AUDIO_RATE,
  countFrames,
  MEZZANINE,
  type NormaliseResult,
  normaliseAnalyser,
  normaliseReasons,
} from "./normalise.js";
export {
  ANALYSERS,
  type AnalysisRun,
  PlanError,
  plan,
  type Registry,
  type RunOptions,
  type RunProgress,
  runAnalyses,
} from "./planner.js";
export {
  chooseFps,
  type ProbeAudio,
  ProbeError,
  type ProbeResult,
  type ProbeVideo,
  probeAnalyser,
  probeFile,
  STANDARD_FPS,
} from "./probe.js";
export {
  ANALYSIS_LOCK_FILE,
  type AnalyseOptions,
  type AnalyseResult,
  analyseProject,
  analysisFile,
  readAnalysisLock,
} from "./project.js";
export type { Analyser, AnalysisContext } from "./types.js";
