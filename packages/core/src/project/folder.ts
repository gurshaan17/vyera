/**
 * Project folders (spec §6.5):
 *
 *   take1.vyera/
 *     project.json        current state
 *     revisions/0001.json full snapshot + the patch that produced it + message
 *     renders/            outputs
 *
 * project.json is always equal to the latest revision's snapshot after any engine write. If a
 * person edits project.json by hand, `loadProject` reports it as `handEdited` and the next
 * update records the hand edit in its revision instead of losing it.
 */
import { access, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  type Fps,
  type InputKind,
  type Output,
  type Project,
  type ProjectInput,
  parseProject,
  parseRevision,
  type Revision,
  revisionFileName,
  SCHEMA_VERSION,
} from "@vyera/schema";
import { probeFile } from "../analysis/probe.js";
import { readJson, sha256File, withLock, writeJsonAtomic } from "./io.js";
import { jsonEqual } from "./patch.js";

export const PROJECT_FILE = "project.json";
export const REVISIONS_DIR = "revisions";
export const RENDERS_DIR = "renders";
export const PROJECT_EXT = ".vyera";

export class ProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectError";
  }
}

export interface CreateProjectOptions {
  /** The source clip. */
  clip: string;
  /** Project folder; defaults to `<clip name>.vyera` next to the clip. */
  dir?: string;
  /** Project timebase; probed from the clip when omitted. */
  fps?: Fps;
  kind?: InputKind;
  output?: Partial<Output>;
  look: { skill: { name: string; version: string }; theme: string };
  /** Clock override, for tests. */
  now?: Date;
}

export interface LoadedProject {
  dir: string;
  project: Project;
  /** The latest revision (its snapshot is the last state the engine wrote). */
  revision: Revision;
  /** project.json was changed outside the engine since the latest revision. */
  handEdited: boolean;
}

export const DEFAULT_OUTPUT: Output = {
  size: [1080, 1920],
  platform: "generic-vertical",
  loudness: -14,
};

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Default project folder for a clip: `/clips/take1.mov` → `/clips/take1.vyera`. */
export function defaultProjectDir(clip: string): string {
  const parsed = path.parse(path.resolve(clip));
  return path.join(parsed.dir, `${parsed.name}${PROJECT_EXT}`);
}

/** Create a project folder for a clip, with revision 1. Refuses to overwrite a project. */
export async function createProject(opts: CreateProjectOptions): Promise<LoadedProject> {
  const clip = path.resolve(opts.clip);
  if (!(await exists(clip))) throw new ProjectError(`clip not found: ${clip}`);
  const dir = path.resolve(opts.dir ?? defaultProjectDir(clip));
  if (await exists(path.join(dir, PROJECT_FILE))) {
    throw new ProjectError(`${dir} already contains a project`);
  }
  await mkdir(path.join(dir, REVISIONS_DIR), { recursive: true });
  await mkdir(path.join(dir, RENDERS_DIR), { recursive: true });

  const input: ProjectInput = {
    vyera: SCHEMA_VERSION,
    timebase: { fps: opts.fps ?? (await probeFile(clip)).fps },
    source: {
      // Relative, with forward slashes, so the folder can move together with its clip.
      path: path.relative(dir, clip).split(path.sep).join("/"),
      sha256: await sha256File(clip),
      kind: opts.kind ?? "talking-head",
    },
    output: { ...DEFAULT_OUTPUT, ...opts.output },
    look: opts.look,
  };
  const project = parseProject(input);
  const revision = parseRevision({
    vyera: SCHEMA_VERSION,
    number: 1,
    createdAt: (opts.now ?? new Date()).toISOString(),
    author: "engine",
    message: "Create project",
    patch: [],
    snapshot: project,
  });

  await withLock(dir, async () => {
    await writeJsonAtomic(path.join(dir, REVISIONS_DIR, revisionFileName(1)), revision);
    await writeJsonAtomic(path.join(dir, PROJECT_FILE), project);
  });
  return { dir, project, revision, handEdited: false };
}

/** Revision numbers present in a project folder, ascending. */
export async function revisionNumbers(dir: string): Promise<number[]> {
  const files = await readdir(path.join(dir, REVISIONS_DIR)).catch(() => [] as string[]);
  return files
    .map((f) => /^(\d{4,})\.json$/.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

export async function readRevision(dir: string, n: number): Promise<Revision> {
  const file = path.join(dir, REVISIONS_DIR, revisionFileName(n));
  if (!(await exists(file))) throw new ProjectError(`revision ${n} does not exist in ${dir}`);
  const rev = parseRevision(await readJson(file));
  if (rev.number !== n) {
    throw new ProjectError(`${file} says it is revision ${rev.number}, not ${n}`);
  }
  return rev;
}

/** Load and validate a project folder. */
export async function loadProject(dirOrFile: string): Promise<LoadedProject> {
  let dir = path.resolve(dirOrFile);
  if (path.basename(dir) === PROJECT_FILE) dir = path.dirname(dir);
  if (!(await exists(path.join(dir, PROJECT_FILE)))) {
    throw new ProjectError(`no ${PROJECT_FILE} in ${dir}`);
  }
  const project = parseProject(await readJson(path.join(dir, PROJECT_FILE)));
  const numbers = await revisionNumbers(dir);
  const latest = numbers.at(-1);
  if (latest === undefined) throw new ProjectError(`${dir} has no revisions`);
  numbers.forEach((n, i) => {
    if (n !== i + 1) throw new ProjectError(`${dir}: revision ${i + 1} is missing`);
  });
  const revision = await readRevision(dir, latest);
  return { dir, project, revision, handEdited: !jsonEqual(project, revision.snapshot) };
}

/** Absolute path of the project's source clip. */
export function sourcePath(loaded: Pick<LoadedProject, "dir" | "project">): string {
  return path.resolve(loaded.dir, loaded.project.source.path);
}
