/**
 * Small, careful file helpers for project folders: atomic JSON writes, a folder lock so two
 * writers (say, an agent and the CLI) never interleave, and streaming SHA-256.
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** Write JSON to a temporary file in the same folder, then rename it into place. */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const tmp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
  );
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  try {
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export const LOCK_FILE = ".vyera.lock";

export class LockedError extends Error {
  constructor(dir: string, holder: string) {
    super(`${dir} is being changed by another process (${holder}); try again in a moment`);
    this.name = "LockedError";
  }
}

/**
 * Run `fn` while holding the folder lock. The lock is a file created with O_EXCL; a lock older
 * than `staleMs` is assumed to belong to a crashed process and is taken over.
 */
export async function withLock<T>(
  dir: string,
  fn: () => Promise<T>,
  { staleMs = 60_000, retries = 20, retryMs = 50 } = {},
): Promise<T> {
  const lock = path.join(dir, LOCK_FILE);
  for (let attempt = 0; ; attempt++) {
    try {
      const handle = await open(lock, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      await handle.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const info = await stat(lock).catch(() => null);
      if (info && Date.now() - info.mtimeMs > staleMs) {
        await rm(lock, { force: true });
        continue;
      }
      if (attempt >= retries) {
        const holder = await readFile(lock, "utf8").catch(() => "unknown");
        throw new LockedError(dir, holder);
      }
      await new Promise((r) => setTimeout(r, retryMs));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}
