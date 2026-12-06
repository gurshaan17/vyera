/** Project folders, revisions and JSON Patch (spec §6.5). */
export {
  type CreateProjectOptions,
  createProject,
  DEFAULT_OUTPUT,
  defaultProjectDir,
  type LoadedProject,
  loadProject,
  PROJECT_EXT,
  PROJECT_FILE,
  ProjectError,
  RENDERS_DIR,
  REVISIONS_DIR,
  readRevision,
  revisionNumbers,
  sourcePath,
} from "./folder.js";
export { LOCK_FILE, LockedError, readJson, sha256File, withLock, writeJsonAtomic } from "./io.js";
export { applyPatch, diff, formatPointer, jsonEqual, PatchError, parsePointer } from "./patch.js";
export {
  type ChangeOptions,
  type ChangeResult,
  type HistoryEntry,
  history,
  revertProject,
  updateProject,
} from "./revisions.js";
