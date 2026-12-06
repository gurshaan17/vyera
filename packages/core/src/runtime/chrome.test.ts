import { createHash } from "node:crypto";
import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeZip } from "../testing/zip.js";
import {
  ChromeNotFoundError,
  chromePlatform,
  ensureChrome,
  findChrome,
  HEADLESS_SHELL,
  headlessShellPath,
  headlessShellUrl,
} from "./chrome.js";
import { DownloadError } from "./download.js";

describe("pinned headless shell", () => {
  it("pins a checksum and size for every platform", () => {
    for (const [p, a] of Object.entries(HEADLESS_SHELL.archives)) {
      expect(a.sha256, p).toMatch(/^[0-9a-f]{64}$/);
      expect(a.size, p).toBeGreaterThan(10_000_000);
    }
  });

  it("knows where to download it", () => {
    expect(headlessShellUrl("mac-arm64", "1.2.3")).toBe(
      "https://storage.googleapis.com/chrome-for-testing-public/1.2.3/mac-arm64/chrome-headless-shell-mac-arm64.zip",
    );
    // CI runs on Linux x64, macOS arm64 and Windows x64, all of which have a build.
    expect(chromePlatform()).toBeDefined();
  });
});

describe("findChrome and ensureChrome", () => {
  const saved = { ...process.env };
  let tmp: string;
  let server: Server;
  let base: string;
  let hits = 0;
  const p = chromePlatform() ?? "linux64";
  const exe = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const zip = makeZip([
    { name: `chrome-headless-shell-${p}/`, mode: 0o040755 },
    { name: `chrome-headless-shell-${p}/${exe}`, data: "#!/bin/sh\n", mode: 0o100755 },
    { name: `chrome-headless-shell-${p}/LICENSE.headless_shell`, data: "BSD" },
  ]);
  const archive = { sha256: createHash("sha256").update(zip).digest("hex"), size: zip.length };

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits++;
      if (req.url === "/shell.zip") res.end(zip);
      else if (req.url === "/tampered.zip") res.end(Buffer.concat([zip, Buffer.from("x")]));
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
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-chrome-"));
    process.env.VYERA_HOME = tmp;
    delete process.env.VYERA_CHROME;
    delete process.env.VYERA_OFFLINE;
    hits = 0;
  });
  afterEach(async () => {
    process.env = { ...saved };
    await rm(tmp, { recursive: true, force: true });
  });

  it("honours VYERA_CHROME, and says when it is wrong", async () => {
    process.env.VYERA_CHROME = path.join(tmp, "nope");
    expect(() => findChrome()).toThrow(ChromeNotFoundError);
    const shell = path.join(tmp, exe);
    await writeFile(shell, "#!/bin/sh\n", { mode: 0o755 });
    process.env.VYERA_CHROME = shell;
    expect(findChrome()).toEqual({ path: shell, kind: "headless-shell", from: "env" });
  });

  it("downloads, verifies and unpacks the headless shell once", async () => {
    const opts = { installed: false, url: `${base}/shell.zip`, archive };
    expect(() => findChrome({ installed: false })).toThrow(ChromeNotFoundError);
    const chrome = await ensureChrome(opts);
    expect(chrome).toEqual({ path: headlessShellPath(), kind: "headless-shell", from: "vyera" });
    await access(chrome.path);
    const root = path.join(tmp, "browsers", "chrome-headless-shell");
    const record = JSON.parse(
      await readFile(path.join(root, `${HEADLESS_SHELL.version}.json`), "utf8"),
    );
    expect(record).toMatchObject({
      version: HEADLESS_SHELL.version,
      sha256: archive.sha256,
      license: "BSD-3-Clause",
    });
    // Only the install and its record are left: no archive, no staging folder.
    expect((await readdir(root)).sort()).toEqual([
      HEADLESS_SHELL.version,
      `${HEADLESS_SHELL.version}.json`,
    ]);

    expect(await ensureChrome(opts)).toEqual(chrome);
    expect(hits).toBe(1);
  });

  it("installs nothing when the checksum does not match", async () => {
    await expect(
      ensureChrome({ installed: false, url: `${base}/tampered.zip`, archive }),
    ).rejects.toThrow(DownloadError);
    const root = path.join(tmp, "browsers", "chrome-headless-shell");
    expect(await readdir(root)).toEqual([]);
  });

  it("does not download when offline", async () => {
    process.env.VYERA_OFFLINE = "1";
    await expect(
      ensureChrome({ installed: false, url: `${base}/shell.zip`, archive }),
    ).rejects.toThrow(/VYERA_OFFLINE=1 forbids downloading chrome-headless-shell/);
    expect(hits).toBe(0);
  });
});
