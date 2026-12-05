/**
 * Shared helpers for the Milestone 0 spikes. Spike code is throwaway: it measures, it does not
 * ship. Anything worth keeping moves into packages/core with tests.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SPIKES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURES = path.join(SPIKES_DIR, ".fixtures");
export const DOWNLOADS = path.join(FIXTURES, "downloads");
export const OUT = path.join(SPIKES_DIR, ".out");

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function fixture(name: string): string {
  const p = path.join(FIXTURES, name);
  if (!existsSync(p)) {
    throw new Error(`missing fixture ${name}; run \`pnpm --filter @vyera/spikes fixtures\``);
  }
  return p;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  ms: number;
}

/** Run a command, collecting output. Rejects on a non-zero exit. */
export function run(
  cmd: string,
  args: string[],
  opts: { input?: Buffer } = {},
): Promise<RunResult> {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      const result = {
        stdout: Buffer.concat(out).toString(),
        stderr: Buffer.concat(err).toString(),
        ms: performance.now() - started,
      };
      if (code === 0) resolve(result);
      else
        reject(new Error(`${cmd} ${args.join(" ")} exited ${code}\n${result.stderr.slice(-2000)}`));
    });
    if (opts.input) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

/** Run a command and return stdout as raw bytes. */
export function runBytes(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => {
      err += d.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited ${code}\n${err.slice(-2000)}`));
    });
  });
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Per-frame MD5s of the decoded video stream (ffmpeg framemd5), for frame-exact comparisons. */
export async function frameHashes(file: string): Promise<string[]> {
  const { stdout } = await run("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-map",
    "0:v:0",
    "-f",
    "framemd5",
    "-",
  ]);
  return stdout
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(",").at(-1)?.trim() ?? "");
}

export async function ffprobe(file: string): Promise<Record<string, unknown>> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_streams",
    "-show_format",
    file,
  ]);
  return JSON.parse(stdout) as Record<string, unknown>;
}

/** Decode audio to mono float32 PCM at the given rate. */
export async function decodeAudio(file: string, rate = 48000): Promise<Float32Array> {
  const buf = await runBytes("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-map",
    "0:a:0",
    "-ac",
    "1",
    "-ar",
    String(rate),
    "-f",
    "f32le",
    "-",
  ]);
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

export async function hardware(): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  try {
    versions.ffmpeg = (await run("ffmpeg", ["-version"])).stdout.split("\n")[0] ?? "";
  } catch {
    versions.ffmpeg = "not found";
  }
  return {
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: String(os.cpus().length),
    memory: `${Math.round(os.totalmem() / 2 ** 30)} GB`,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    node: process.version,
    ...versions,
  };
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  if (s.length === 0) return Number.NaN;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

export function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return Number.NaN;
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i] as number;
}

export function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}
