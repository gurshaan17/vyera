import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeJsonAtomic } from "../project/io.js";
import { JobNotFoundError, Jobs } from "./jobs.js";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Jobs", () => {
  let tmp: string;
  let jobs: Jobs;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-jobs-"));
    jobs = new Jobs(tmp);
  });
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  it("returns at once, reports progress, then the result", async () => {
    let finish = () => {};
    const gate = new Promise<void>((r) => {
      finish = r;
    });
    const job = await jobs.start("test", { n: 1 }, async (ctx) => {
      ctx.progress(0.5, "halfway");
      await gate;
      return { answer: 42 };
    });
    expect(job.status).toBe("running");
    const mid = await jobs.get(job.id);
    expect([mid.status, mid.progress, mid.stage]).toEqual(["running", 0.5, "halfway"]);
    finish();
    const done = await jobs.wait<{ answer: number }>(job.id);
    expect([done.status, done.progress, done.result?.answer]).toEqual(["done", 1, 42]);
    // Another process reads the same state from disk.
    expect((await new Jobs(tmp).get(job.id)).status).toBe("done");
  });

  it("reports a failure with its message", async () => {
    const job = await jobs.start("test", {}, async () => {
      throw new Error("ffmpeg fell over");
    });
    const done = await jobs.wait(job.id);
    expect([done.status, done.error]).toEqual(["failed", "ffmpeg fell over"]);
  });

  it("cancels through the signal", async () => {
    const job = await jobs.start("test", {}, async (ctx) => {
      while (!ctx.signal.aborted) await delay(5);
      ctx.signal.throwIfAborted();
    });
    const done = await jobs.cancel(job.id);
    expect(done.status).toBe("cancelled");
    expect((await jobs.get(job.id)).status).toBe("cancelled");
  });

  it("reports a job whose process has gone as interrupted", async () => {
    const id = "job_0123456789ab";
    await writeJsonAtomic(path.join(tmp, `${id}.json`), {
      id,
      kind: "render",
      input: {},
      status: "running",
      pid: 2 ** 22 + 17, // above any real pid
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progress: 0.3,
      stage: "frames",
      eta: 10,
      result: null,
      error: null,
    });
    const s = await jobs.get(id);
    expect([s.status, s.eta]).toEqual(["interrupted", null]);
    expect((await jobs.list()).map((j) => j.id)).toContain(id);
  });

  it("refuses ids it does not know, and paths", async () => {
    await expect(jobs.get("job_ffffffffffff")).rejects.toThrow(JobNotFoundError);
    await expect(jobs.get("../../etc/passwd")).rejects.toThrow(JobNotFoundError);
  });
});
