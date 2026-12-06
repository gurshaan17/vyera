/**
 * @vyera/schema — the contract between every Vyera package.
 *
 * Everything a Vyera project folder contains is described here (spec §6.5, §6.6), and every
 * other package validates against it.
 */

/** Current project schema version written by this engine. */
export const SCHEMA_VERSION = "0.2";

export interface SchemaVersion {
  major: number;
  minor: number;
}

export function parseSchemaVersion(value: string): SchemaVersion {
  const match = /^(\d+)\.(\d+)$/.exec(value);
  if (!match) {
    throw new Error(`Invalid schema version "${value}": expected "MAJOR.MINOR"`);
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * The engine refuses unknown major versions and migrates known minors (spec §6.6).
 * Pre-1.0 every minor is treated as breaking, so 0.x must match exactly in its minor.
 */
export function isSupportedSchemaVersion(value: string, current: string = SCHEMA_VERSION): boolean {
  const v = parseSchemaVersion(value);
  const c = parseSchemaVersion(current);
  if (v.major !== c.major) return false;
  if (c.major === 0) return v.minor === c.minor;
  return v.minor <= c.minor;
}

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
  SkillManifest,
  SoundAsset,
  Theme,
  TypeStyle,
} from "./skill.js";
export { Cuts, Fps, Frame, KeepRange, Timebase, Word } from "./timebase.js";
