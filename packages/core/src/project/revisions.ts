/**
 * Changing a project: every change is a new revision (spec §6.5). A revision stores the full
 * snapshot, the patch that turns the previous snapshot into it, who made it and why, so history
 * reads as a list of intentions and any revision can be restored.
 *
 * Writes happen under the folder lock. project.json is written before the revision file: if
 * the process dies in between, the next load sees project.json as hand-edited and the next
 * change records it, so nothing is lost.
 */
import path from "node:path";
import {
  type Author,
  type Patch,
  type Project,
  parseProject,
  parseRevision,
  type Revision,
  revisionFileName,
  SCHEMA_VERSION,
} from "@vyera/schema";
import {
  type LoadedProject,
  loadProject,
  PROJECT_FILE,
  ProjectError,
  REVISIONS_DIR,
  readRevision,
  revisionNumbers,
} from "./folder.js";
import { withLock, writeJsonAtomic } from "./io.js";
import { applyPatch, diff, jsonEqual } from "./patch.js";

export interface ChangeOptions {
  author?: Author;
  /** Clock override, for tests. */
  now?: Date;
}

export interface ChangeResult extends LoadedProject {
  /** False when the change left the project as it was; no revision is written then. */
  changed: boolean;
}

export interface HistoryEntry {
  number: number;
  createdAt: string;
  author: Author;
  message: string;
  /** Number of patch operations in the revision. */
  ops: number;
}

const MAX_MESSAGE = 500;
const HAND_EDIT_NOTE = " (includes hand edits to project.json)";

function withNote(message: string, note: string): string {
  return message.length + note.length <= MAX_MESSAGE
    ? message + note
    : `${message.slice(0, MAX_MESSAGE - note.length - 1)}…${note}`;
}

/**
 * Write the next revision. `next` receives the loaded project and returns the new state, raw
 * (it is validated here); `patch` is the change as the caller expressed it, recorded when it
 * reproduces the new snapshot exactly, otherwise a computed diff is recorded instead.
 */
async function commit(
  dir: string,
  message: string,
  next: (loaded: LoadedProject) => { state: unknown; patch?: Patch },
  { author = "agent", now }: ChangeOptions,
): Promise<ChangeResult> {
  const trimmed = message.trim();
  if (trimmed === "") throw new ProjectError("a change needs a message saying why");
  const resolved = (await loadProject(dir)).dir;

  return withLock(resolved, async () => {
    // Load again under the lock so a concurrent writer's revision is never overwritten.
    const loaded = await loadProject(resolved);
    const { state, patch } = next(loaded);
    const project: Project = parseProject(state);
    const base = loaded.revision.snapshot;
    if (jsonEqual(project, base)) {
      // Nothing changed (or a hand edit was undone by this change): keep files as they are,
      // but make sure project.json matches the latest revision again.
      if (loaded.handEdited) await writeJsonAtomic(path.join(resolved, PROJECT_FILE), project);
      return { ...loaded, project, handEdited: false, changed: false };
    }

    let recorded = patch;
    if (recorded === undefined || loaded.handEdited || !reproduces(base, recorded, project)) {
      recorded = diff(base, project);
    }
    const number = loaded.revision.number + 1;
    const revision: Revision = parseRevision({
      vyera: SCHEMA_VERSION,
      number,
      createdAt: (now ?? new Date()).toISOString(),
      author,
      message: loaded.handEdited ? withNote(trimmed, HAND_EDIT_NOTE) : trimmed,
      patch: recorded,
      snapshot: project,
    });
    await writeJsonAtomic(path.join(resolved, PROJECT_FILE), project);
    await writeJsonAtomic(path.join(resolved, REVISIONS_DIR, revisionFileName(number)), revision);
    return { dir: resolved, project, revision, handEdited: false, changed: true };
  });
}

function reproduces(base: Project, patch: Patch, target: Project): boolean {
  try {
    return jsonEqual(applyPatch(base, patch), target);
  } catch {
    return false;
  }
}

/**
 * Apply a JSON Patch to the project and record it as a new revision. The patch is applied to
 * project.json as it is now (hand edits included); if it fails, or the result is not a valid
 * project, nothing is written and the error says why.
 */
export function updateProject(
  dir: string,
  patch: Patch,
  message: string,
  opts: ChangeOptions = {},
): Promise<ChangeResult> {
  return commit(
    dir,
    message,
    (loaded) => ({ state: applyPatch(loaded.project, patch), patch }),
    opts,
  );
}

/**
 * Restore the state of revision `n` as a new revision, so the revert itself is part of history
 * and can be undone in turn.
 */
export async function revertProject(
  dir: string,
  n: number,
  opts: ChangeOptions & { message?: string } = {},
): Promise<ChangeResult> {
  const target = await readRevision((await loadProject(dir)).dir, n);
  return commit(
    dir,
    opts.message ?? `Revert to revision ${n}`,
    () => ({ state: target.snapshot }),
    {
      author: "user",
      ...opts,
    },
  );
}

/** Every revision, oldest first. */
export async function history(dir: string): Promise<HistoryEntry[]> {
  const { dir: resolved } = await loadProject(dir);
  const out: HistoryEntry[] = [];
  for (const n of await revisionNumbers(resolved)) {
    const r = await readRevision(resolved, n);
    out.push({
      number: r.number,
      createdAt: r.createdAt,
      author: r.author,
      message: r.message,
      ops: r.patch.length,
    });
  }
  return out;
}
