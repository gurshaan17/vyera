import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExecError, exec, findTool, resetTools, ToolNotFoundError, vyeraHome } from "./index.js";

const saved = { ...process.env };
let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-runtime-"));
  resetTools();
});
afterEach(async () => {
  process.env = { ...saved };
  resetTools();
  await rm(tmp, { recursive: true, force: true });
});

const unix = process.platform !== "win32";

describe("vyeraHome", () => {
  it("honours VYERA_HOME", () => {
    process.env.VYERA_HOME = tmp;
    expect(vyeraHome()).toBe(tmp);
    delete process.env.VYERA_HOME;
    expect(vyeraHome()).toBe(path.join(os.homedir(), ".vyera"));
  });
});

describe.runIf(unix)("findTool", () => {
  async function fakeTool(file: string, firstLine: string) {
    await writeFile(file, `#!/bin/sh\necho "${firstLine}"\n`);
    await chmod(file, 0o755);
  }

  it("prefers the env override, then ~/.vyera/bin, then PATH", async () => {
    const bin = path.join(tmp, "home", "bin");
    await mkdir(bin, { recursive: true });
    await fakeTool(path.join(bin, "ffprobe"), "ffprobe from vyera");
    await fakeTool(path.join(tmp, "custom"), "ffprobe from env");
    process.env.VYERA_HOME = path.join(tmp, "home");

    expect(findTool("ffprobe")).toMatchObject({ from: "vyera", version: "ffprobe from vyera" });
    resetTools();
    process.env.VYERA_FFPROBE = path.join(tmp, "custom");
    expect(findTool("ffprobe")).toMatchObject({ from: "env", version: "ffprobe from env" });
  });

  it("explains a broken override and a missing tool", () => {
    process.env.VYERA_FFMPEG = path.join(tmp, "nope");
    expect(() => findTool("ffmpeg")).toThrow(/VYERA_FFMPEG=.*does not run/);
    delete process.env.VYERA_FFMPEG;
    process.env.VYERA_HOME = tmp;
    process.env.PATH = tmp;
    expect(() => findTool("ffmpeg")).toThrow(ToolNotFoundError);
  });
});

describe.runIf(unix)("exec", () => {
  it("collects stdout, passes stdin and streams stderr", async () => {
    const chunks: string[] = [];
    const r = await exec("/bin/sh", ["-c", "cat; echo oops >&2"], {
      input: "hello",
      onStderr: (c) => chunks.push(c),
    });
    expect(r.stdout.toString()).toBe("hello");
    expect(r.stderr).toBe("oops\n");
    expect(chunks.join("")).toBe("oops\n");
  });

  it("rejects with the exit code and the end of stderr", async () => {
    const e = await exec("/bin/sh", ["-c", "echo bad >&2; exit 3"]).catch((x) => x);
    expect(e).toBeInstanceOf(ExecError);
    expect(e.code).toBe(3);
    expect(e.message).toMatch(/exit 3\):\nbad/);
  });

  it("can be cancelled", async () => {
    const ac = new AbortController();
    const p = exec("/bin/sh", ["-c", "sleep 5"], { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toThrow(/abort/i);
  });
});
