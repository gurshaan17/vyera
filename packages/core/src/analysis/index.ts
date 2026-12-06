/** The analysis layer (spec §6.2, §6.3). */
export { streamPcm, writeWav } from "./audio.js";
export {
  AnalysisCache,
  type CacheEntry,
  type CacheRequest,
  cacheKey,
  canonicalJson,
} from "./cache.js";
export {
  createMatteAnalyser,
  loadRvm,
  MATTE_FILE,
  MATTE_MAX,
  MatteError,
  type MatteResult,
  type Matter,
  type MatterLoader,
  matteAnalyser,
  matteSize,
  RVM_MODEL,
  rvmRatio,
} from "./matte.js";
export {
  AUDIO_RATE,
  countFrames,
  MEZZANINE,
  type NormaliseResult,
  normaliseAnalyser,
  normalisedMedia,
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
export {
  adaptiveThreshold,
  analyseEnvelope,
  complement,
  DEFAULT_SILENCE_SETTINGS,
  envelopeOf,
  type SilenceResult,
  type SilenceSettings,
  type Span,
  silenceAnalyser,
  speechSpans,
} from "./silence.js";
export type { Analyser, AnalysisContext } from "./types.js";
export {
  type DtwPreset,
  glossaryPrompt,
  tokensToWords,
  WHISPER_DTW,
  WHISPER_MODEL,
  type WhisperJson,
  type WordsResult,
  wordsAnalyser,
} from "./words.js";
