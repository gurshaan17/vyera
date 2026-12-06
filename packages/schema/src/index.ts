/**
 * @vyera/schema — the contract between every Vyera package.
 *
 * Everything a Vyera project folder contains is described here (spec §6.5, §6.6), and every
 * other package validates against it.
 */

export {
  AnalyserName,
  AnalyserRef,
  HexColour,
  Id,
  InputKind,
  JsonValue,
  Origin,
  SemVer,
  Sha256,
  SkillRef,
  Slug,
} from "./common.js";
export {
  formatPath,
  jsonSchemas,
  parseAnalysisLock,
  parseProject,
  parseRecipe,
  parseRevision,
  parseSkillManifest,
  parseTheme,
  SchemaError,
  type SchemaIssue,
} from "./parse.js";
export {
  AnalysisRefs,
  CameraEvent,
  CameraMove,
  CaptionSettings,
  CaptionsLayer,
  Decisions,
  Emphasis,
  ImageLayer,
  Layer,
  Look,
  Music,
  Output,
  Project,
  type ProjectInput,
  SfxCue,
  ShapeLayer,
  Source,
  TemplateLayer,
  TextLayer,
  VideoLayer,
} from "./project.js";
export {
  AnalysisLock,
  Author,
  JsonPointer,
  LockedAnalysis,
  Patch,
  PatchOp,
  Revision,
  revisionFileName,
} from "./revision.js";
export {
  AssetLicense,
  EngineRange,
  Motion,
  Recipe,
  SkillManifest,
  SoundAsset,
  Theme,
  TypeStyle,
} from "./skill.js";
export { Cuts, Fps, Frame, KeepRange, Timebase, Word } from "./timebase.js";
export {
  isSupportedSchemaVersion,
  parseSchemaVersion,
  SCHEMA_VERSION,
  type SchemaVersion,
} from "./version.js";
