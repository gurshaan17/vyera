import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasFfmpeg, makeAudio, makeClip, makeRotated, makeVfr } from "../testing/media.js";
import { chooseFps, interpretProbe, ProbeError, probeFile } from "./probe.js";

describe("chooseFps", () => {
  it("snaps to standard rates", () => {
    expect(chooseFps([30, 1], [30, 1], false)).toEqual([30, 1]);
    expect(chooseFps([30000, 1001], [2997, 100], false)).toEqual([30000, 1001]);
    expect(chooseFps([90000, 1], [29_950, 1000], true)).toEqual([30000, 1001]);
    expect(chooseFps([30, 1], [257, 10], true)).toEqual([30, 1]);
    expect(chooseFps([25, 1], [25, 1], false)).toEqual([25, 1]);
    expect(chooseFps([15, 1], [15, 1], false)).toEqual([15, 1]);
    expect(chooseFps(null, null, false)).toEqual([30, 1]);
  });
});

describe("interpretProbe", () => {
  it("reads rotation from the display matrix or the rotate tag", () => {
    const base = {
      index: 0,
      codec_type: "video",
      width: 1920,
      height: 1080,
      r_frame_rate: "30/1",
      avg_frame_rate: "30/1",
    };
    const a = interpretProbe("x", { streams: [{ ...base, side_data_list: [{ rotation: -90 }] }] });
    expect(a.video).toMatchObject({ rotation: 90, displaySize: [1080, 1920] });
    const b = interpretProbe("x", { streams: [{ ...base, tags: { rotate: "270" } }] });
    expect(b.video?.rotation).toBe(270);
  });

  it("skips cover art and refuses files with nothing to edit", () => {
    const art = {
      index: 0,
      codec_type: "video",
      width: 500,
      height: 500,
      disposition: { attached_pic: 1 },
    };
    const audio = {
      index: 1,
      codec_type: "audio",
      codec_name: "mp3",
      sample_rate: "44100",
      channels: 2,
    };
    expect(interpretProbe("x", { streams: [art, audio] }).video).toBeNull();
    expect(() => interpretProbe("x", { streams: [] })).toThrow(ProbeError);
  });
});

describe.runIf(hasFfmpeg())("probeFile", () => {
  let tmp: string;
  let clip: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-probe-"));
    clip = await makeClip(path.join(tmp, "ntsc.mp4"), { fps: "30000/1001", size: "320x240" });
  });
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  it("reads a CFR clip", async () => {
    const p = await probeFile(clip);
    expect(p.fps).toEqual([30000, 1001]);
    expect(p.durationMs).toBeGreaterThan(1900);
    expect(p.durationMs).toBeLessThan(2200);
    expect(p.video).toMatchObject({
      width: 320,
      height: 240,
      rotation: 0,
      vfr: false,
      codec: "h264",
    });
    expect(p.audio).toHaveLength(1);
    expect(p.audio[0]).toMatchObject({ sampleRate: 48000, channels: 1 });
  });

  it("reads rotation", async () => {
    const p = await probeFile(await makeRotated(clip, path.join(tmp, "rotated.mp4")));
    expect(p.video).toMatchObject({ rotation: 90, displaySize: [240, 320] });
  });

  it("flags VFR and keeps the nominal rate", async () => {
    const src = await makeClip(path.join(tmp, "30.mp4"), { fps: "30" });
    const p = await probeFile(await makeVfr(src, path.join(tmp, "vfr.mp4")));
    expect(p.video?.vfr).toBe(true);
    expect(p.fps).toEqual([30, 1]);
  });

  it("reads audio-only files", async () => {
    const p = await probeFile(await makeAudio(path.join(tmp, "vo.wav")));
    expect(p.video).toBeNull();
    expect(p.audio[0]?.sampleRate).toBe(44100);
  });

  it("explains a file that is not media", async () => {
    const junk = path.join(tmp, "junk.mov");
    await writeFile(junk, "not media");
    await expect(probeFile(junk)).rejects.toThrow(/cannot read .*junk\.mov/);
  });
});
