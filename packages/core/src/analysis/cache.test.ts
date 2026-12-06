import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnalysisCache, cacheKey, canonicalJson } from "./cache.js";

const source = "a".repeat(64);
let tmp: string;
let cache: AnalysisCache;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-cache-"));
  cache = new AnalysisCache(tmp);
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

describe("cacheKey", () => {
  it("ignores key order but not values", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe(
      '{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}',
    );
    expect(cacheKey(source, "words@1", { a: 1, b: 2 })).toBe(
      cacheKey(source, "words@1", { b: 2, a: 1 }),
    );
    expect(cacheKey(source, "words@1", { a: 1 })).not.toBe(cacheKey(source, "words@2", { a: 1 }));
    expect(cacheKey(source, "words@1")).not.toBe(cacheKey(source, "words@1", { a: 1 }));
  });
});

describe("AnalysisCache", () => {
  it("builds once, then hits", async () => {
    let builds = 0;
    const build = async (work: string) => {
      builds++;
      await writeFile(path.join(work, "extra.bin"), "bytes");
      return { duration: 12, file: "extra.bin" };
    };
    const a = await cache.getOrBuild({ source, ref: "probe@1" }, build);
    const b = await cache.getOrBuild({ source, ref: "probe@1" }, build);
    expect(builds).toBe(1);
    expect(b).toEqual(a);
    expect(a.dir).toBe(path.join(tmp, source, "probe@1", a.key));
    expect(await readFile(path.join(a.dir, a.result.file), "utf8")).toBe("bytes");
    const meta = JSON.parse(await readFile(path.join(a.dir, "meta.json"), "utf8"));
    expect(meta).toMatchObject({ ref: "probe@1", key: a.key, source });
  });

  it("shares one build between concurrent callers", async () => {
    let builds = 0;
    const build = async () => {
      builds++;
      await new Promise((r) => setTimeout(r, 20));
      return 1;
    };
    const results = await Promise.all(
      [1, 2, 3].map(() => cache.getOrBuild({ source, ref: "silence@1" }, build)),
    );
    expect(builds).toBe(1);
    expect(new Set(results.map((r) => r.dir)).size).toBe(1);
  });

  it("leaves nothing behind when a build fails", async () => {
    await expect(
      cache.getOrBuild({ source, ref: "matte@1" }, async () => {
        throw new Error("model missing");
      }),
    ).rejects.toThrow("model missing");
    expect(await readdir(path.join(tmp, source, "matte@1"))).toEqual([]);
    expect(await cache.get({ source, ref: "matte@1" })).toBeUndefined();
  });

  it("keeps the first entry when two caches race", async () => {
    const other = new AnalysisCache(tmp);
    const [a, b] = await Promise.all([
      cache.getOrBuild({ source, ref: "beats@1" }, async () => "first"),
      other.getOrBuild({ source, ref: "beats@1" }, async () => "second"),
    ]);
    expect(a.result).toBe(b.result);
    expect(await readdir(path.join(tmp, source, "beats@1"))).toHaveLength(1);
  });

  it("clears a source", async () => {
    await cache.getOrBuild({ source, ref: "probe@1" }, async () => 1);
    await cache.clear(source);
    expect(await cache.get({ source, ref: "probe@1" })).toBeUndefined();
  });
});
