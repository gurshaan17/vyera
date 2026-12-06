import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasFfmpeg, makeClip } from "../testing/media.js";
import {
  createProject,
  defaultProjectDir,
  loadProject,
  ProjectError,
  readRevision,
  revisionNumbers,
  sourcePath,
} from "./folder.js";
import { LOCK_FILE, LockedError, withLock } from "./io.js";

let tmp: string;
let clip: string;
const look = { skill: { name: "backdrop", version: "0.1.0" }, theme: "backdrop/ink" };
const now = new Date("2026-12-06T12:00:00Z");

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-project-"));
  clip = path.join(tmp, "take1.mov");
  await writeFile(clip, "not really a video");
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

describe("createProject", () => {
  it("writes project.json, revision 1 and renders/ next to the clip", async () => {
    const p = await createProject({ clip, fps: [30, 1], look, now });
    expect(p.dir).toBe(path.join(tmp, "take1.vyera"));
    expect(p.project.source).toEqual({
      path: "../take1.mov",
      // sha256("not really a video")
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      kind: "talking-head",
    });
    expect(p.project.output).toEqual({
      size: [1080, 1920],
      platform: "generic-vertical",
      loudness: -14,
    });
    expect(await revisionNumbers(p.dir)).toEqual([1]);
    const rev = await readRevision(p.dir, 1);
    expect(rev).toMatchObject({
      number: 1,
      author: "engine",
      message: "Create project",
      patch: [],
    });
    expect(rev.createdAt).toBe("2026-12-06T12:00:00.000Z");
    expect(JSON.parse(await readFile(path.join(p.dir, "project.json"), "utf8"))).toEqual(p.project);
    expect(sourcePath(p)).toBe(clip);
  });

  it("hashes the clip", async () => {
    const a = await createProject({ clip, fps: [30, 1], look });
    await writeFile(path.join(tmp, "other.mov"), "different bytes");
    const b = await createProject({ clip: path.join(tmp, "other.mov"), fps: [30, 1], look });
    expect(a.project.source.sha256).not.toBe(b.project.source.sha256);
  });

  it("refuses a missing clip, an existing project and an invalid look", async () => {
    await expect(
      createProject({ clip: path.join(tmp, "nope.mov"), fps: [30, 1], look }),
    ).rejects.toThrow(ProjectError);
    await createProject({ clip, fps: [30, 1], look });
    await expect(createProject({ clip, fps: [30, 1], look })).rejects.toThrow(
      /already contains a project/,
    );
    await expect(
      createProject({
        clip,
        dir: path.join(tmp, "x.vyera"),
        fps: [30, 1],
        look: { ...look, theme: "ink" },
      }),
    ).rejects.toThrow(/invalid project/);
  });

  it.runIf(hasFfmpeg())("probes the frame rate when none is given", async () => {
    const real = await makeClip(path.join(tmp, "pal.mp4"), { fps: "25", seconds: 1 });
    const p = await createProject({ clip: real, look });
    expect(p.project.timebase.fps).toEqual([25, 1]);
  });

  it("names the default folder after the clip", () => {
    expect(defaultProjectDir("/clips/take1.mov")).toBe(path.resolve("/clips/take1.vyera"));
  });
});

describe("loadProject", () => {
  it("loads from the folder or from project.json", async () => {
    const created = await createProject({ clip, fps: [30000, 1001], look });
    const a = await loadProject(created.dir);
    const b = await loadProject(path.join(created.dir, "project.json"));
    expect(a.project).toEqual(created.project);
    expect(b.revision.number).toBe(1);
    expect(a.handEdited).toBe(false);
  });

  it("notices hand edits", async () => {
    const { dir } = await createProject({ clip, fps: [30, 1], look });
    const file = path.join(dir, "project.json");
    const json = JSON.parse(await readFile(file, "utf8"));
    json.decisions.music.enabled = false;
    await writeFile(file, JSON.stringify(json));
    expect((await loadProject(dir)).handEdited).toBe(true);
  });

  it("explains broken folders", async () => {
    await expect(loadProject(tmp)).rejects.toThrow(/no project.json/);
    const { dir } = await createProject({ clip, fps: [30, 1], look });
    await writeFile(path.join(dir, "project.json"), "{ nope");
    await expect(loadProject(dir)).rejects.toThrow(/not valid JSON/);
    await writeFile(path.join(dir, "project.json"), JSON.stringify({ vyera: "0.1" }));
    await expect(loadProject(dir)).rejects.toThrow(/written for schema 0.1/);
  });

  it("refuses gaps in the revision history", async () => {
    const { dir, revision } = await createProject({ clip, fps: [30, 1], look });
    await writeFile(
      path.join(dir, "revisions", "0003.json"),
      JSON.stringify({ ...revision, number: 3 }),
    );
    await expect(loadProject(dir)).rejects.toThrow(/revision 2 is missing/);
  });
});

describe("withLock", () => {
  it("serialises writers and releases the lock", async () => {
    const order: string[] = [];
    await Promise.all([
      withLock(tmp, async () => {
        order.push("a1");
        await new Promise((r) => setTimeout(r, 30));
        order.push("a2");
      }),
      withLock(tmp, async () => {
        order.push("b1");
        order.push("b2");
      }),
    ]);
    expect(order.join(",")).toMatch(/^(a1,a2,b1,b2|b1,b2,a1,a2)$/);
  });

  it("gives up with LockedError when the holder stays", async () => {
    await writeFile(path.join(tmp, LOCK_FILE), "someone");
    await expect(withLock(tmp, async () => 1, { retries: 2, retryMs: 5 })).rejects.toThrow(
      LockedError,
    );
  });

  it("takes over a stale lock", async () => {
    await writeFile(path.join(tmp, LOCK_FILE), "crashed");
    expect(await withLock(tmp, async () => 42, { staleMs: -1 })).toBe(42);
  });
});
