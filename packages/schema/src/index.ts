/**
 * @vyera/schema — the contract between every Vyera package.
 *
 * The full project schema (spec §6.6) lands here before any engine module is written.
 * For now this exposes the versioning rules every other package relies on.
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

export { Cuts, Fps, Frame, KeepRange, Timebase, Word } from "./timebase.js";
