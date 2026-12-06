/**
 * The content-addressed analysis cache (spec §6.2):
 *
 *   ~/.vyera/cache/<source sha256>/<analyser>@<version>/<cache key>/
 *     result.json   the analyser's output
 *     meta.json     what produced it
 *     ...           any files the analyser wrote (e.g. a normalised mezzanine)
 *
 * The cache key hashes the source, the analyser ref and its settings, so changing any of them
 * means a new entry and old entries stay valid. Entries are built in a temporary folder and
 * renamed into place, so a half-built entry is never visible; when two builds race, the first
 * rename wins and the other is discarded.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { AnalyserRef, JsonValue, Sha256 } from "@vyera/schema";
import { writeJsonAtomic } from "../project/io.js";
import { vyeraHome } from "../runtime/index.js";
import { ENGINE_VERSION } from "../version.js";

export const RESULT_FILE = "result.json";
export const META_FILE = "meta.json";

/** JSON with object keys sorted, so equal values always hash the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

export function cacheKey(source: Sha256, ref: AnalyserRef, settings: JsonValue = {}): Sha256 {
  return createHash("sha256").update(canonicalJson({ source, ref, settings })).digest("hex");
}

export interface CacheEntry<T> {
  key: Sha256;
  /** Folder holding the entry's files. */
  dir: string;
  result: T;
}

export interface CacheRequest {
  source: Sha256;
  ref: AnalyserRef;
  settings?: JsonValue;
}

export class AnalysisCache {
  readonly root: string;
  private readonly inFlight = new Map<string, Promise<CacheEntry<unknown>>>();

  constructor(root = path.join(vyeraHome(), "cache")) {
    this.root = path.resolve(root);
  }

  entryDir({ source, ref, settings }: CacheRequest): { key: Sha256; dir: string } {
    const key = cacheKey(source, ref, settings);
    return { key, dir: path.join(this.root, source, ref, key) };
  }

  async get<T>(req: CacheRequest): Promise<CacheEntry<T> | undefined> {
    const { key } = this.entryDir(req);
    return this.getByKey<T>(req.source, req.ref, key);
  }

  /** An entry by its recorded key, as `analysis.lock.json` names it. */
  async getByKey<T>(
    source: Sha256,
    ref: AnalyserRef,
    key: Sha256,
  ): Promise<CacheEntry<T> | undefined> {
    const dir = path.join(this.root, source, ref, key);
    let text: string;
    try {
      text = await readFile(path.join(dir, RESULT_FILE), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
    return { key, dir, result: JSON.parse(text) as T };
  }

  /**
   * Return the cached entry, or build it. `build` gets an empty working folder for any files it
   * wants to keep and returns the JSON result; paths it reports should be relative to that
   * folder, because the folder is renamed once the build succeeds.
   */
  async getOrBuild<T>(
    req: CacheRequest,
    build: (workDir: string) => Promise<T>,
  ): Promise<CacheEntry<T>> {
    const hit = await this.get<T>(req);
    if (hit) return hit;
    const { key, dir } = this.entryDir(req);
    const running = this.inFlight.get(dir);
    if (running) return running as Promise<CacheEntry<T>>;
    const job = this.build(req, key, dir, build).finally(() => this.inFlight.delete(dir));
    this.inFlight.set(dir, job);
    return job;
  }

  private async build<T>(
    req: CacheRequest,
    key: Sha256,
    dir: string,
    build: (workDir: string) => Promise<T>,
  ): Promise<CacheEntry<T>> {
    const work = `${dir}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await mkdir(work, { recursive: true });
    try {
      const result = await build(work);
      await writeJsonAtomic(path.join(work, RESULT_FILE), result);
      await writeJsonAtomic(path.join(work, META_FILE), {
        ref: req.ref,
        key,
        source: req.source,
        settings: req.settings ?? {},
        engine: ENGINE_VERSION,
        createdAt: new Date().toISOString(),
      });
      try {
        await rename(work, dir);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "EPERM") throw e;
        // Someone else finished first; theirs is equally valid.
        await rm(work, { recursive: true, force: true });
      }
      const entry = await this.get<T>(req);
      if (!entry) throw new Error(`analysis cache entry vanished: ${dir}`);
      return entry;
    } catch (e) {
      await rm(work, { recursive: true, force: true });
      throw e;
    }
  }

  /** Remove every entry for a source, or the whole cache. */
  async clear(source?: Sha256): Promise<void> {
    await rm(source ? path.join(this.root, source) : this.root, { recursive: true, force: true });
  }
}
