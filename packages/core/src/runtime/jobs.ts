/**
 * Jobs (spec §6.7): long work, such as a render, runs in the background, so a tool call returns
 * at once with a job id and clients with short timeouts can poll for progress, ETA and the
 * result.
 *
 * A job runs in the process that started it. Its state is also written to
 * `~/.vyera/jobs/<id>.json`, so another process (a CLI after the MCP server, or the server
 * after a restart) can read it; a job whose process has gone is reported as `interrupted`.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { readJson, writeJsonAtomic } from "../project/io.js";
import { vyeraHome } from "./index.js";

export type JobStatus = "running" | "done" | "failed" | "cancelled" | "interrupted";

export interface JobState<R = unknown> {
  id: string;
  kind: string;
  /** What the job was asked to do, for people reading the state. */
  input: { [k: string]: unknown };
  status: JobStatus;
  pid: number;
  startedAt: string;
  updatedAt: string;
  /** 0–1. */
  progress: number;
  /** What it is doing now, e.g. "audio" or "frames". */
  stage: string | null;
  /** Seconds left, estimated from progress so far; null until there is enough to go on. */
  eta: number | null;
  result: R | null;
  error: string | null;
}

export interface JobContext {
  signal: AbortSignal;
  progress(fraction: number, stage?: string): void;
}

export class JobNotFoundError extends Error {
  constructor(id: string) {
    super(`there is no job "${id}"`);
    this.name = "JobNotFoundError";
  }
}

const JOB_ID = /^job_[0-9a-f]{12}$/;
/** Finished jobs are forgotten after a week. */
const KEEP_MS = 7 * 24 * 3600 * 1000;
/** Progress is written to disk at most this often. */
const WRITE_EVERY_MS = 500;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

interface Running {
  state: JobState;
  controller: AbortController;
  done: Promise<JobState>;
  lastWrite: number;
  writing: Promise<void>;
}

export class Jobs {
  readonly dir: string;
  private readonly running = new Map<string, Running>();

  constructor(dir: string = path.join(vyeraHome(), "jobs")) {
    this.dir = dir;
  }

  private file(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }

  /** Writes queue behind each other so an older state never lands last. */
  private persist(r: Running): Promise<void> {
    const snapshot = { ...r.state };
    r.lastWrite = Date.now();
    r.writing = r.writing
      .then(() => writeJsonAtomic(this.file(snapshot.id), snapshot))
      .catch(() => {});
    return r.writing;
  }

  /** Start `run` in the background; returns its initial state at once. */
  async start<R>(
    kind: string,
    input: { [k: string]: unknown },
    run: (ctx: JobContext) => Promise<R>,
  ): Promise<JobState<R>> {
    await mkdir(this.dir, { recursive: true });
    await this.prune().catch(() => {});
    const now = new Date().toISOString();
    const state: JobState = {
      id: `job_${randomBytes(6).toString("hex")}`,
      kind,
      input,
      status: "running",
      pid: process.pid,
      startedAt: now,
      updatedAt: now,
      progress: 0,
      stage: null,
      eta: null,
      result: null,
      error: null,
    };
    const controller = new AbortController();
    const started = Date.now();
    const r: Running = {
      state,
      controller,
      done: Promise.resolve(state),
      lastWrite: 0,
      writing: Promise.resolve(),
    };
    this.running.set(state.id, r);
    await this.persist(r);

    const ctx: JobContext = {
      signal: controller.signal,
      progress: (fraction, stage) => {
        if (state.status !== "running") return;
        state.progress = Math.min(1, Math.max(state.progress, fraction));
        if (stage !== undefined) state.stage = stage;
        state.updatedAt = new Date().toISOString();
        const elapsed = (Date.now() - started) / 1000;
        state.eta =
          state.progress >= 0.02 && elapsed >= 1
            ? Math.round((elapsed / state.progress) * (1 - state.progress))
            : null;
        if (Date.now() - r.lastWrite >= WRITE_EVERY_MS) void this.persist(r);
      },
    };
    r.done = (async () => {
      try {
        const result = await run(ctx);
        if (controller.signal.aborted) throw controller.signal.reason;
        Object.assign(state, { status: "done", result, progress: 1, eta: 0 });
      } catch (e) {
        if (controller.signal.aborted) Object.assign(state, { status: "cancelled", eta: null });
        else
          Object.assign(state, {
            status: "failed",
            eta: null,
            error: e instanceof Error ? e.message : String(e),
          });
      }
      state.updatedAt = new Date().toISOString();
      await this.persist(r);
      this.running.delete(state.id);
      return { ...state };
    })();
    return { ...state } as JobState<R>;
  }

  /** The job's state, from this process or from disk. */
  async get<R = unknown>(id: string): Promise<JobState<R>> {
    const r = this.running.get(id);
    if (r) return { ...r.state } as JobState<R>;
    if (!JOB_ID.test(id)) throw new JobNotFoundError(id);
    let state: JobState<R>;
    try {
      state = (await readJson(this.file(id))) as JobState<R>;
    } catch {
      throw new JobNotFoundError(id);
    }
    // Running, but not here and its process is gone (or this process forgot it: a restart
    // that reused the pid).
    if (state.status === "running" && (state.pid === process.pid || !alive(state.pid))) {
      state.status = "interrupted";
      state.eta = null;
      state.error = "the process running this job stopped before it finished";
    }
    return state;
  }

  /** Wait for a job of this process to finish. */
  async wait<R = unknown>(id: string): Promise<JobState<R>> {
    const r = this.running.get(id);
    return (r ? await r.done : await this.get(id)) as JobState<R>;
  }

  /** Cancel a job of this process; a finished job is returned as it is. */
  async cancel<R = unknown>(id: string): Promise<JobState<R>> {
    const r = this.running.get(id);
    if (!r) {
      const state = await this.get<R>(id);
      if (state.status === "running") {
        throw new Error(`job "${id}" runs in another process (${state.pid}); cancel it there`);
      }
      return state;
    }
    r.controller.abort(new Error("cancelled"));
    return (await r.done) as JobState<R>;
  }

  /** Jobs on disk, newest first. */
  async list(): Promise<JobState[]> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    const ids = names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5));
    const states = await Promise.all(
      ids.filter((id) => JOB_ID.test(id)).map((id) => this.get(id).catch(() => null)),
    );
    return states
      .filter((s): s is JobState => s !== null)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** Forget finished jobs older than a week. */
  private async prune(): Promise<void> {
    const cutoff = Date.now() - KEEP_MS;
    for (const name of await readdir(this.dir)) {
      if (!name.endsWith(".json")) continue;
      const file = path.join(this.dir, name);
      const s = await stat(file).catch(() => null);
      if (s && s.mtimeMs < cutoff) await rm(file, { force: true });
    }
  }
}
