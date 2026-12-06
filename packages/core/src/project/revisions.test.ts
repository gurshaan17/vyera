import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProject, loadProject, readRevision } from "./folder.js";
import { applyPatch, PatchError } from "./patch.js";
import { history, revertProject, updateProject } from "./revisions.js";

let tmp: string;
let dir: string;
const look = { skill: { name: "backdrop", version: "0.1.0" }, theme: "backdrop/ink" };
const now = new Date("2026-12-06T12:00:00Z");

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-revisions-"));
  const clip = path.join(tmp, "take1.mov");
  await writeFile(clip, "clip");
  dir = (await createProject({ clip, fps: [30, 1], look, now })).dir;
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

const addTitle = [
  {
    op: "add" as const,
    path: "/layers/-",
    value: { id: "title", type: "text", text: "Hello", to: 60 },
  },
];

describe("updateProject", () => {
  it("applies the patch, fills defaults and writes revision 2", async () => {
    const r = await updateProject(dir, addTitle, "Add a title", { now });
    expect(r.changed).toBe(true);
    expect(r.revision).toMatchObject({ number: 2, author: "agent", message: "Add a title" });
    expect(r.project.layers[0]).toMatchObject({
      id: "title",
      origin: "skill",
      behindSubject: false,
    });
    // The patch as written does not reproduce the defaulted snapshot, so a diff is recorded.
    const base = (await readRevision(dir, 1)).snapshot;
    expect(applyPatch(base, r.revision.patch)).toEqual(r.project);
    const onDisk = JSON.parse(await readFile(path.join(dir, "project.json"), "utf8"));
    expect(onDisk).toEqual(r.project);
    expect((await loadProject(dir)).handEdited).toBe(false);
  });

  it("records the caller's patch when it is exact", async () => {
    const patch = [{ op: "replace" as const, path: "/decisions/music/enabled", value: false }];
    const r = await updateProject(dir, patch, "No music", { author: "user" });
    expect(r.revision.patch).toEqual(patch);
    expect(r.revision.author).toBe("user");
  });

  it("writes nothing when the patch fails or the result is invalid", async () => {
    await expect(updateProject(dir, [{ op: "remove", path: "/nope" }], "Break it")).rejects.toThrow(
      PatchError,
    );
    await expect(
      updateProject(
        dir,
        [{ op: "replace", path: "/output/size", value: [1081, 1920] }],
        "Odd size",
      ),
    ).rejects.toThrow(/must be even/);
    await updateProject(dir, addTitle, "Add a title");
    await expect(updateProject(dir, addTitle, "Add it twice")).rejects.toThrow(/already used/);
    expect((await history(dir)).map((h) => h.number)).toEqual([1, 2]);
  });

  it("needs a message", async () => {
    await expect(updateProject(dir, addTitle, "  ")).rejects.toThrow(/needs a message/);
  });

  it("writes no revision for a change that changes nothing", async () => {
    const r = await updateProject(
      dir,
      [{ op: "replace", path: "/decisions/music/enabled", value: true }],
      "Same",
    );
    expect(r.changed).toBe(false);
    expect(r.revision.number).toBe(1);
  });

  it("keeps hand edits and says so", async () => {
    const file = path.join(dir, "project.json");
    const json = JSON.parse(await readFile(file, "utf8"));
    json.decisions.captions.maxWordsPerLine = 2;
    await writeFile(file, JSON.stringify(json));
    const r = await updateProject(dir, addTitle, "Add a title");
    expect(r.project.decisions.captions.maxWordsPerLine).toBe(2);
    expect(r.revision.message).toBe("Add a title (includes hand edits to project.json)");
    const base = (await readRevision(dir, 1)).snapshot;
    expect(applyPatch(base, r.revision.patch)).toEqual(r.project);
  });

  it("serialises concurrent writers without losing a change", async () => {
    await Promise.all([
      updateProject(dir, addTitle, "Add a title"),
      updateProject(
        dir,
        [{ op: "replace", path: "/decisions/music/enabled", value: false }],
        "No music",
      ),
    ]);
    const { project, revision } = await loadProject(dir);
    expect(revision.number).toBe(3);
    expect(project.layers).toHaveLength(1);
    expect(project.decisions.music.enabled).toBe(false);
  });
});

describe("revertProject and history", () => {
  it("restores an old state as a new revision", async () => {
    await updateProject(dir, addTitle, "Add a title", { now });
    await updateProject(
      dir,
      [{ op: "replace", path: "/layers/0/text", value: "Hi" }],
      "Shorter title",
      { now },
    );
    const r = await revertProject(dir, 1, { now });
    expect(r.revision).toMatchObject({
      number: 4,
      author: "user",
      message: "Revert to revision 1",
    });
    expect(r.project).toEqual((await readRevision(dir, 1)).snapshot);

    const undo = await revertProject(dir, 3, { message: "Undo the revert", author: "agent" });
    expect(undo.project.layers[0]).toMatchObject({ text: "Hi" });

    expect(await history(dir)).toEqual([
      {
        number: 1,
        createdAt: now.toISOString(),
        author: "engine",
        message: "Create project",
        ops: 0,
      },
      { number: 2, createdAt: now.toISOString(), author: "agent", message: "Add a title", ops: 1 },
      {
        number: 3,
        createdAt: now.toISOString(),
        author: "agent",
        message: "Shorter title",
        ops: 1,
      },
      {
        number: 4,
        createdAt: now.toISOString(),
        author: "user",
        message: "Revert to revision 1",
        ops: 1,
      },
      {
        number: 5,
        createdAt: expect.any(String),
        author: "agent",
        message: "Undo the revert",
        ops: 1,
      },
    ]);
  });

  it("refuses an unknown revision", async () => {
    await expect(revertProject(dir, 9)).rejects.toThrow(/revision 9 does not exist/);
  });
});
