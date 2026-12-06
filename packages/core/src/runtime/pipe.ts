/**
 * A tool fed through stdin, frame by frame, with backpressure: the matte encoder and the video
 * encoder. A pipe to a process that died (cancelled, or failed) never drains, so a write also
 * stops waiting when the process or its stdin closes.
 */
import { spawn } from "node:child_process";
import { ExecError, findTool, type ToolName } from "./index.js";

export interface PipeWriter {
  /** Write one chunk, waiting while the pipe is full. Throws once the process has stopped. */
  write(chunk: Uint8Array): Promise<void>;
  /** Close stdin and wait for a clean exit. */
  end(): Promise<void>;
  /** The tail of what the process printed. */
  readonly stderr: string;
}

export interface PipeOptions {
  signal?: AbortSignal | undefined;
  cwd?: string | undefined;
}

export function pipeTo(
  name: ToolName,
  args: readonly string[],
  opts: PipeOptions = {},
): PipeWriter {
  const { signal } = opts;
  const child = spawn(findTool(name).path, args, {
    stdio: ["pipe", "ignore", "pipe"],
    signal,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d: string) => {
    stderr = (stderr + d).slice(-16_000);
  });
  child.stdin.on("error", () => {});
  child.on("error", () => {});
  const closed = new Promise<number | null>((resolve) => child.on("close", resolve));
  const stopped = () => new ExecError(name, child.exitCode, stderr || "it stopped early");
  return {
    get stderr() {
      return stderr;
    },
    async write(chunk) {
      signal?.throwIfAborted();
      if (child.exitCode !== null || child.stdin.destroyed) throw stopped();
      if (!child.stdin.write(chunk)) {
        await new Promise<void>((resolve) => {
          const done = () => {
            child.stdin.off("drain", done);
            child.stdin.off("close", done);
            child.off("close", done);
            resolve();
          };
          child.stdin.once("drain", done);
          child.stdin.once("close", done);
          child.once("close", done);
        });
        signal?.throwIfAborted();
      }
    },
    async end() {
      child.stdin.end();
      const code = await closed;
      signal?.throwIfAborted();
      if (code !== 0) throw new ExecError(name, code, stderr);
    },
  };
}
