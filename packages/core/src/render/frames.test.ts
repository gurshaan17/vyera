import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool } from "../runtime/index.js";
import { hasFfmpeg, makeImage, makeLavfi, pixelAt, rawPixels } from "../testing/media.js";
import { baseFill, cameraWindow, REST } from "./camera.js";
import { compositeStill, extractFrame, seekTime } from "./frames.js";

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

  // The matte analyser writes .mkv; after a seek it starts a millisecond off the .mp4 clip.
  it.each(["mp4", "mkv"])(
    "composites bg · subject cut by the matte · fg (%s matte)",
    async (ext) => {
      const size: [number, number] = [160, 120];
      const subject = await makeLavfi(path.join(tmp, "grey.mp4"), "color=c=0x808080:s=160x120");
      // White (the subject) on the left half only.
      const matte = await makeLavfi(
        path.join(tmp, `matte.${ext}`),
        "color=c=black:s=160x120,drawbox=x=0:y=0:w=80:h=120:color=white:t=fill",
      );
      // The graphics image: background pass (blue) on the left, an empty front pass on the right.
      const graphics = await makeImage(
        path.join(tmp, "graphics.png"),
        "color=c=0x0000ff:s=320x120,format=rgba,drawbox=x=160:y=0:w=160:h=120:color=black@0:t=fill:replace=1",
      );
      const out = path.join(tmp, `out-${ext}.png`);
      await compositeStill({
        size,
        fps: [30, 1],
        graphics,
        hasBg: true,
        subject: { media: subject, frame: 3, fill: baseFill(size, size), matte },
        window: cameraWindow(size, REST),
        background: "#000000",
        out,
      });
      const [lr, lg, lb] = await pixelAt(out, 20, 60);
      expect(Math.abs(lr - 128) + Math.abs(lg - 128) + Math.abs(lb - 128)).toBeLessThan(12);
      const [rr, rg, rb] = await pixelAt(out, 140, 60);
      expect(rb).toBeGreaterThan(200);
      expect(rr + rg).toBeLessThan(40);
    },
  );
  it("shows the clip itself behind an empty background pass, not the background colour", async () => {
    const size: [number, number] = [160, 120];
    const subject = await makeLavfi(path.join(tmp, "green.mp4"), "color=c=0x00c000:s=160x120");
    const matte = await makeLavfi(
      path.join(tmp, "matte-left.mkv"),
      "color=c=black:s=160x120,drawbox=x=0:y=0:w=80:h=120:color=white:t=fill",
    );
    // Both passes empty: a background layer could have been drawn here, but none is.
    const graphics = await makeImage(
      path.join(tmp, "empty.png"),
      "color=c=black@0:s=320x120,format=rgba",
    );
    const out = path.join(tmp, "plate.png");
    await compositeStill({
      size,
      fps: [30, 1],
      graphics,
      hasBg: true,
      subject: { media: subject, frame: 3, fill: baseFill(size, size), matte },
      window: cameraWindow(size, REST),
      background: "#FF00FF",
      out,
    });
    for (const x of [20, 140]) {
      const [r, g, b] = await pixelAt(out, x, 60);
      expect(g, `x=${x}`).toBeGreaterThan(170);
      expect(r + b, `x=${x}`).toBeLessThan(40);
    }
  });
});
