import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureModel, hasModel, type ModelSpec, modelPath } from "./models.js";

const bytes = Buffer.from("pretend these are model weights");
const spec: ModelSpec = {
  id: "test-model",
  file: "test.bin",
  url: "http://unused.invalid/test.bin",
  sha256: createHash("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  license: "MIT",
  homepage: "https://example.invalid",
};

let server: Server;
let base: string;
let hits = 0;
let tmp: string;
const saved = { ...process.env };

beforeAll(async () => {
  server = createServer((req, res) => {
    hits++;
    if (req.url === "/good") res.end(bytes);
    else if (req.url === "/bad") res.end(Buffer.from("tampered"));
    else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-models-"));
  process.env.VYERA_HOME = tmp;
  hits = 0;
});
afterEach(async () => {
  process.env = { ...saved };
  await rm(tmp, { recursive: true, force: true });
});

describe("ensureModel", () => {
  it("downloads, verifies, records the licence, then reuses", async () => {
    const seen: number[] = [];
    const file = await ensureModel(spec, { url: `${base}/good`, onProgress: (r) => seen.push(r) });
    expect(file).toBe(path.join(tmp, "models", "test.bin"));
    expect(await readFile(file)).toEqual(bytes);
    expect(seen.at(-1)).toBe(bytes.length);
    const rec = JSON.parse(await readFile(`${file}.json`, "utf8"));
    expect(rec).toMatchObject({ id: "test-model", license: "MIT", sha256: spec.sha256 });
    expect(await hasModel(spec)).toBe(true);
    await ensureModel(spec, { url: `${base}/good` });
    expect(hits).toBe(1);
  });

  it("refuses a file that fails its checksum and leaves nothing behind", async () => {
    await expect(ensureModel(spec, { url: `${base}/bad` })).rejects.toThrow(/failed its checksum/);
    await expect(ensureModel(spec, { url: `${base}/missing` })).rejects.toThrow(/HTTP 404/);
    expect(await hasModel(spec)).toBe(false);
    expect(await readdir(path.join(tmp, "models"))).toEqual([]);
  });

  it("accepts a correct file placed by hand, and replaces a wrong one", async () => {
    await mkdir(path.join(tmp, "models"), { recursive: true });
    await writeFile(modelPath(spec), bytes);
    await ensureModel(spec, { url: `${base}/missing` });
    expect(hits).toBe(0);

    await writeFile(modelPath(spec), "wrong");
    expect(await hasModel(spec)).toBe(false);
    await ensureModel(spec, { url: `${base}/good` });
    expect(await readFile(modelPath(spec))).toEqual(bytes);
  });

  it("does not download when offline", async () => {
    process.env.VYERA_OFFLINE = "1";
    await expect(ensureModel(spec, { url: `${base}/good` })).rejects.toThrow(/VYERA_OFFLINE=1/);
    expect(hits).toBe(0);
  });
});
