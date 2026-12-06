import { lstat, mkdtemp, readFile, readlink, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeZip, type ZipEntry as TestEntry } from "../testing/zip.js";
import { unzip, ZipError } from "./unzip.js";

describe("unzip", () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-unzip-"));
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  const zipOf = async (name: string, entries: TestEntry[]) => {
    const file = path.join(tmp, `${name}.zip`);
    await writeFile(file, makeZip(entries));
    return file;
  };

  it("extracts stored and deflated files, folders and modes", async () => {
    const zip = await zipOf("ok", [
      { name: "app/", mode: 0o040755 },
      { name: "app/run", data: "#!/bin/sh\necho hi\n", mode: 0o100755 },
      { name: "app/notes.txt", data: "hello ".repeat(100), deflate: true },
    ]);
    const out = path.join(tmp, "ok");
    expect(await unzip(zip, out)).toEqual(["app/run", "app/notes.txt"]);
    expect(await readFile(path.join(out, "app", "notes.txt"), "utf8")).toBe("hello ".repeat(100));
    if (process.platform !== "win32") {
      expect((await stat(path.join(out, "app", "run"))).mode & 0o111).not.toBe(0);
    }
  });

  it.skipIf(process.platform === "win32")("recreates symlinks inside the archive", async () => {
    const zip = await zipOf("links", [
      { name: "lib/real.dylib", data: "binary" },
      { name: "lib/current.dylib", data: "real.dylib", mode: 0o120777 },
    ]);
    const out = path.join(tmp, "links");
    await unzip(zip, out);
    const link = path.join(out, "lib", "current.dylib");
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readlink(link)).toBe("real.dylib");
    expect(await readFile(link, "utf8")).toBe("binary");
  });

  it("refuses paths and links that leave the destination", async () => {
    for (const [label, entries] of [
      ["dotdot", [{ name: "../evil", data: "x" }]],
      ["absolute", [{ name: "/etc/evil", data: "x" }]],
      ["drive", [{ name: "C:/evil", data: "x" }]],
      ["backslash", [{ name: "a\\..\\..\\evil", data: "x" }]],
      ["link", [{ name: "a/link", data: "../../outside", mode: 0o120777 }]],
    ] as [string, TestEntry[]][]) {
      await expect(
        unzip(await zipOf(label, entries), path.join(tmp, label)),
        label,
      ).rejects.toThrow(ZipError);
    }
  });

  it("refuses files that are not zips", async () => {
    const file = path.join(tmp, "not.zip");
    await writeFile(file, "just text");
    await expect(unzip(file, path.join(tmp, "not"))).rejects.toThrow(/not a zip archive/);
  });
});
