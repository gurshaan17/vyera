import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../runtime/index.js";
import { hasFfmpeg, makeImage, makeLavfi, pixelAt, rawPixels } from "../testing/media.js";
import { REST, subjectCrop } from "./camera.js";
import { compositeFrame, extractFrame, seekTime } from "./frames.js";

describe("seekTime", () => {
  it("aims half a frame early and never before zero", () => {
    expect(seekTime(0, [30, 1])).toBe("0.000000");
    expect(seekTime(30, [30, 1])).toBe("0.983333");
    expect(seekTime(1, [30000, 1001])).toBe("0.016683");
  });
});

describe.runIf(hasFfmpeg())("frames", () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-frames-"));
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  const reference = async (clip: string, n: number, out: string) => {
    await runTool("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      clip,
      "-vf",
      `select=eq(n\\,${n})`,
      "-frames:v",
      "1",
      out,
    ]);
    return out;
  };

  for (const [label, rate, fps] of [
    ["30 fps", "30", [30, 1]],
    ["29.97 fps", "30000/1001", [30000, 1001]],
  ] as [string, string, Fps][]) {
    it(`reads exactly frame n at ${label}`, async () => {
      const clip = await makeLavfi(
        path.join(tmp, `count-${rate.replace("/", "_")}.mp4`),
        "testsrc2=s=160x120",
        {
          seconds: 3,
          fps: rate,
        },
      );
      for (const n of [0, 1, 29, 30, 47, 89]) {
        const got = path.join(tmp, `got-${n}.png`);
        await extractFrame(clip, n, fps, got);
        const want = await reference(clip, n, path.join(tmp, `want-${n}.png`));
        expect((await rawPixels(got)).equals(await rawPixels(want)), `frame ${n}`).toBe(true);
      }
    });
  }

  it("composites bg · subject cut by the matte · fg", async () => {
    const size: [number, number] = [160, 120];
    const subject = await makeLavfi(path.join(tmp, "grey.mp4"), "color=c=0x808080:s=160x120");
    // White (the subject) on the left half only.
    const matte = await makeLavfi(
      path.join(tmp, "matte.mp4"),
      "color=c=black:s=160x120,drawbox=x=0:y=0:w=80:h=120:color=white:t=fill",
    );
    const bg = await makeImage(path.join(tmp, "bg.png"), "color=c=0x0000ff:s=160x120");
    const out = path.join(tmp, "out.png");
    await compositeFrame({
      size,
      fps: [30, 1],
      bg,
      subject: { media: subject, frame: 3, crop: subjectCrop(size, size, REST) },
      matte,
      out,
    });
    const [lr, lg, lb] = await pixelAt(out, 20, 60);
    expect(Math.abs(lr - 128) + Math.abs(lg - 128) + Math.abs(lb - 128)).toBeLessThan(12);
    const [rr, rg, rb] = await pixelAt(out, 140, 60);
    expect(rb).toBeGreaterThan(200);
    expect(rr + rg).toBeLessThan(40);
  });
});
