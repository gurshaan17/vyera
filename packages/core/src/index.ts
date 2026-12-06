/**
 * @vyera/core — the Vyera engine library.
 *
 * Three layers (spec §6.2): analysis → edit → render. CLI and MCP are thin adapters over
 * this package; no business logic lives anywhere else.
 */

export * from "./analysis/index.js";
export {
  cutVoice,
  MIX_RATE,
  MixError,
  type MixOptions,
  type MixResult,
  mixAudio,
  sampleAt,
  TRUE_PEAK,
} from "./audio/mix.js";
export * from "./compose/index.js";
export {
  type CheckStatus,
  type DoctorCheck,
  type DoctorReport,
  type DoctorSkill,
  doctor,
} from "./doctor/index.js";
export * from "./edit/index.js";
export * from "./project/index.js";
export * from "./render/index.js";
export {
  type Chrome,
  ChromeNotFoundError,
  type ChromePlatform,
  chromePlatform,
  type EnsureChromeOptions,
  ensureChrome,
  findChrome,
  HEADLESS_SHELL,
  hasChrome,
  headlessShellPath,
  headlessShellUrl,
} from "./runtime/chrome.js";
export { DownloadError, type DownloadOptions } from "./runtime/download.js";
export {
  ExecError,
  type ExecOptions,
  type ExecResult,
  exec,
  findTool,
  resetTools,
  runTool,
  type Tool,
  type ToolName,
  ToolNotFoundError,
  vyeraHome,
} from "./runtime/index.js";
export {
  type JobContext,
  JobNotFoundError,
  type JobState,
  type JobStatus,
  Jobs,
} from "./runtime/jobs.js";
export {
  type EnsureModelOptions,
  ensureModel,
  hasModel,
  MODELS,
  ModelError,
  type ModelId,
  type ModelSpec,
  modelPath,
  modelsDir,
} from "./runtime/models.js";
export { type PipeOptions, type PipeWriter, pipeTo } from "./runtime/pipe.js";
export { unzip, ZipError } from "./runtime/unzip.js";
export * from "./skills/index.js";
export {
  CutMap,
  type FrameSpan,
  frameToMs,
  frameToSeconds,
  msToFrame,
  msToFrameCeil,
  normaliseKeeps,
  removeTimelineSpan,
  retimeWords,
  secondsToFrame,
  type TimelineWord,
  wordSourceSpan,
} from "./timeline/index.js";
export { ENGINE_VERSION, SCHEMA_VERSION } from "./version.js";
