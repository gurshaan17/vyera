/**
 * Downloading a pinned file (spec §9, §10): streamed to a temporary file in the destination's
 * folder while it is hashed, and moved into place only when the SHA-256 matches.
 */
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";

export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DownloadError";
  }
}

export interface DownloadOptions {
  signal?: AbortSignal | undefined;
  /** Bytes received so far and the expected total. */
  onProgress?: ((received: number, total: number) => void) | undefined;
}

/** True when `VYERA_OFFLINE=1` forbids downloads. */
export const offline = () => process.env.VYERA_OFFLINE === "1";

/**
 * Download `url` to `dest`, checking it against `sha256`. `what` names it in errors. Nothing
 * is left at `dest` unless the checksum matched.
 */
export async function downloadVerified(
  what: string,
  url: string,
  dest: string,
  expected: { sha256: string; size: number },
  opts: DownloadOptions = {},
): Promise<void> {
  const response = await fetch(url, {
    signal: opts.signal ?? null,
    headers: { "user-agent": "vyera" },
  });
  if (!response.ok || !response.body) {
    throw new DownloadError(`downloading ${what} from ${url} failed: HTTP ${response.status}`);
  }
  const total = Number(response.headers.get("content-length")) || expected.size;
  await mkdir(path.dirname(dest), { recursive: true });
  const part = path.join(
    path.dirname(dest),
    `.${path.basename(dest)}.${randomBytes(4).toString("hex")}.part`,
  );
  const hash = createHash("sha256");
  let received = 0;
  try {
    const body = Readable.fromWeb(response.body as ReadableStream);
    body.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      received += chunk.length;
      opts.onProgress?.(received, total);
    });
    await pipeline(body, createWriteStream(part), opts.signal ? { signal: opts.signal } : {});
    const digest = hash.digest("hex");
    if (digest !== expected.sha256) {
      throw new DownloadError(
        `${what} from ${url} failed its checksum (expected ${expected.sha256}, got ${digest}); not installed`,
      );
    }
    await rename(part, dest);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}
