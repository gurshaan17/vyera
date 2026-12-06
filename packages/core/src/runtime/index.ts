/**
 * Runtime: where Vyera keeps its files, how it finds the external tools it needs (ffmpeg,
 * ffprobe and whisper.cpp today; Chromium later) and how it runs them (spec §6.8, §10).
 *
 * Tools are looked up in this order: an environment override (`VYERA_FFMPEG`), the engine's own
 * `~/.vyera/bin`, then `PATH`. Downloading a pinned build when none is found comes later.
 */
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Vyera's home folder: `$VYERA_HOME`, or `~/.vyera`. */
export function vyeraHome(): string {
  const env = process.env.VYERA_HOME;
  return env ? path.resolve(env) : path.join(os.homedir(), ".vyera");
}

export type ToolName = "ffmpeg" | "ffprobe" | "whisper";

interface ToolSpec {
  /** Executable names to look for, in order. */
  binaries: readonly string[];
  versionArgs: readonly string[];
  install: string;
}

const TOOLS: Record<ToolName, ToolSpec> = {
  ffmpeg: {
    binaries: ["ffmpeg"],
    versionArgs: ["-version"],
    install: "Install ffmpeg (https://ffmpeg.org/download.html)",
  },
  ffprobe: {
    binaries: ["ffprobe"],
    versionArgs: ["-version"],
    install: "Install ffmpeg, which includes ffprobe (https://ffmpeg.org/download.html)",
  },
  whisper: {
    binaries: ["whisper-cli", "whisper-cpp"],
    versionArgs: ["--version"],
    install:
      "Install whisper.cpp (`brew install whisper-cpp`, or build it from https://github.com/ggml-org/whisper.cpp)",
  },
};

export interface Tool {
  name: ToolName;
  path: string;
  /** First line of `<tool> -version`. */
  version: string;
  /** Where it was found. */
  from: "env" | "vyera" | "path";
}

export class ToolNotFoundError extends Error {
  readonly tool: ToolName;
  constructor(tool: ToolName, detail: string) {
    super(
      `${tool} was not found (${detail}). ${TOOLS[tool].install}, or set ${envVar(tool)} to its path.`,
    );
    this.name = "ToolNotFoundError";
    this.tool = tool;
  }
}

const envVar = (tool: ToolName) => `VYERA_${tool.toUpperCase()}`;
const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name);

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function onPath(name: string): string | undefined {
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase())
      : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

function versionOf(file: string, args: readonly string[]): string | undefined {
  const r = spawnSync(file, args, { encoding: "utf8", timeout: 10_000 });
  if (r.error || r.status !== 0) return undefined;
  return r.stdout.split("\n")[0]?.trim() || undefined;
}

const found = new Map<ToolName, Tool>();

/** Locate a tool, remembering the answer for the life of the process. */
export function findTool(name: ToolName): Tool {
  const cached = found.get(name);
  if (cached) return cached;

  const spec = TOOLS[name];
  const candidates: { path: string | undefined; from: Tool["from"] }[] = [
    { path: process.env[envVar(name)], from: "env" },
    ...spec.binaries.map((b) => ({
      path: path.join(vyeraHome(), "bin", exe(b)),
      from: "vyera" as const,
    })),
    ...spec.binaries.map((b) => ({ path: onPath(b), from: "path" as const })),
  ];
  for (const c of candidates) {
    if (!c.path) continue;
    const ok = isExecutable(c.path) && versionOf(c.path, spec.versionArgs);
    if (ok) {
      const tool: Tool = { name, path: c.path, version: ok, from: c.from };
      found.set(name, tool);
      return tool;
    }
    if (c.from === "env") {
      throw new ToolNotFoundError(name, `${envVar(name)}=${c.path} does not run`);
    }
  }
  throw new ToolNotFoundError(name, "not in ~/.vyera/bin or on PATH");
}

/** Forget located tools (tests, or after installing one). */
export function resetTools(): void {
  found.clear();
}

export interface ExecOptions {
  /** Bytes to write to stdin. */
  input?: Buffer | string | undefined;
  signal?: AbortSignal | undefined;
  /** Called with each chunk of stdout; when given, stdout is streamed and not collected. */
  onStdout?: ((chunk: Buffer) => void) | undefined;
  /** Called with each chunk of stderr, e.g. to parse ffmpeg progress. */
  onStderr?: ((chunk: string) => void) | undefined;
  /** Working directory of the process. */
  cwd?: string | undefined;
}

export interface ExecResult {
  stdout: Buffer;
  stderr: string;
}

export class ExecError extends Error {
  readonly code: number | null;
  readonly stderr: string;
  constructor(command: string, code: number | null, stderr: string) {
    const tail = stderr.trim().split("\n").slice(-12).join("\n");
    super(`${command} failed (exit ${code ?? "signal"})${tail ? `:\n${tail}` : ""}`);
    this.name = "ExecError";
    this.code = code;
    this.stderr = stderr;
  }
}

/** Run a program without a shell, collecting stdout as bytes. Rejects on a non-zero exit. */
export function exec(
  file: string,
  args: readonly string[],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ["pipe", "pipe", "pipe"],
      signal: opts.signal,
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    });
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => {
      if (opts.onStdout) opts.onStdout(d);
      else out.push(d);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => {
      // Keep the tail only; ffmpeg can be chatty over long runs.
      err = (err + d).slice(-64_000);
      opts.onStderr?.(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else reject(new ExecError(path.basename(file), code, err));
    });
    child.stdin.on("error", () => {}); // the child may exit before reading stdin
    child.stdin.end(opts.input);
  });
}

/** Run a located tool. */
export function runTool(
  name: ToolName,
  args: readonly string[],
  opts?: ExecOptions,
): Promise<ExecResult> {
  return exec(findTool(name).path, args, opts);
}

/** ffmpeg's major version, from `ffmpeg -version`; Infinity for builds from git (`N-…`). */
export function ffmpegMajor(): number {
  const m = /version\s+(?:n)?(\d+)\./.exec(findTool("ffmpeg").version);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

/**
 * Arguments that read a filter graph from `file`, which has no length limit (a Windows command
 * line has 32K characters): `-/filter_complex` from ffmpeg 7, `-filter_complex_script` before.
 */
export function filterScriptArgs(file: string): string[] {
  return ffmpegMajor() >= 7 ? ["-/filter_complex", file] : ["-filter_complex_script", file];
}
