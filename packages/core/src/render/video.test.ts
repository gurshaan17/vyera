import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleAt } from "../audio/mix.js";
import { SCENE_VERSION, type Scene } from "../compose/scene.js";
import { hasChrome } from "../runtime/chrome.js";
import { runTool } from "../runtime/index.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg, makeLavfi, rawPixels } from "../testing/media.js";
import { extractFrame } from "./frames.js";
import { openSceneRenderer } from "./scene-renderer.js";
import { feedFrames, keepFilter, renderVideo, videoSize } from "./video.js";

describe("videoSize", () => {
  it("keeps the scene's size for final and fits a proxy in 540×960", () => {
    expect(videoSize("final", [1080, 1920])).toEqual([1080, 1920]);
    expect(videoSize("proxy", [1080, 1920])).toEqual([540, 960]);
    expect(videoSize("proxy", [1920, 1080])).toEqual([960, 540]);
    expect(videoSize("proxy", [1080, 1080])).toEqual([540, 540]);
    expect(videoSize("proxy", [216, 384])).toEqual([216, 384]);
  });
});

describe("keepFilter", () => {
  it("selects half-open ranges and numbers what it keeps", () => {
    expect(
      keepFilter(
        [
          { from: 0, to: 10 },
          { from: 20, to: 25 },
        ],
        [30000, 1001],
      ),
    ).toBe("select='between(n,0,9)+between(n,20,24)',setpts=N/(30000/1001)/TB");
  });
});

describe("feedFrames", () => {
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("writes frames in order however the workers finish", async () => {
    const out: number[] = [];
    let maxAhead = 0;
    await feedFrames(
      40,
      4,
      async (f) => {
        await delay(Math.random() * 5);
        maxAhead = Math.max(maxAhead, f - out.length);
        return Buffer.from([f]);
      },
      { write: async (b) => void out.push(b[0] ?? -1) },
    );
    expect(out).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(maxAhead).toBeLessThanOrEqual(8);
  });

  it("stops at the first failure of a page", async () => {
    let rendered = 0;
    await expect(
      feedFrames(
        100,
        3,
        async (f) => {
          rendered++;
          if (f === 5) throw new Error("page broke");
          await delay(1);
          return Buffer.alloc(1);
        },
        { write: async () => {} },
      ),
    ).rejects.toThrow("page broke");
    expect(rendered).toBeLessThan(20);
  });

  it("stops when the writer fails", async () => {
    await expect(
      feedFrames(100, 3, async () => Buffer.alloc(1), {
        write: async () => {
          throw new Error("encoder stopped");
        },
      }),
    ).rejects.toThrow("encoder stopped");
  });
});

describe.runIf(hasFfmpeg() && hasChrome())("renderVideo", { timeout: 120_000 }, () => {
  let tmp: string;
  let registry: SkillRegistry;
  let clip: string;
  let matte: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-video-"));
    // A test pattern whose hue turns a lot every frame, so a frame off shows everywhere.
    clip = path.join(tmp, "clip.mp4");
    await runTool("ffmpeg", [
      ...["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=216x384:r=30:d=1,hue=H=n*0.7"],
      ...["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1"],
      ...["-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"],
      clip,
    ]);
    matte = await makeLavfi(
      path.join(tmp, "matte.mkv"),
      "color=c=black:s=108x192,drawbox=x=0:y=0:w=54:h=192:color=white:t=fill",
    );
    const skill = path.join(tmp, "skills", "demo");
    await mkdir(skill, { recursive: true });
    await writeFile(
      path.join(skill, "manifest.json"),
      JSON.stringify({
        name: "demo",
        version: "0.1.0",
        engine: ">=0.0",
        description: "demo",
        inputs: ["talking-head"],
        license: "Apache-2.0",
      }),
    );
    await writeFile(path.join(skill, "SKILL.md"), "# demo");
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  // Frames 0–9 and 20–29 of the clip; a punch-in over timeline 12–15; a red bar in front for
  // the first 5 frames and a blue panel behind the subject throughout.
  const scene: () => Scene = () => ({
    scene: SCENE_VERSION,
    fps: [30, 1],
    size: [216, 384],
    frames: 20,
    source: {
      file: clip,
      frames: 30,
      size: [216, 384],
      matte,
      keeps: [
        { from: 0, to: 10 },
        { from: 20, to: 30 },
      ],
    },
    themeRef: "demo/plain",
    theme: { palette: { background: "#000000" } },
    words: [],
    captions: null,
    layers: [
      {
        id: "bar",
        template: "vyera/shape",
        pass: "fg",
        from: 0,
        to: 5,
        z: 0,
        origin: "skill",
        props: { shape: "rect", x: 0, y: 0, w: 1080, h: 200, fill: "#FF0000" },
      },
      {
        id: "panel",
        template: "vyera/shape",
        pass: "bg",
        from: 0,
        to: 20,
        z: 0,
        origin: "skill",
        props: { shape: "rect", fill: "#0000FF" },
      },
    ],
    camera: [{ move: "punch-in", from: 12, to: 16, amount: 1.5 }],
    sfx: [],
    music: null,
    needsMatte: true,
    output: { platform: "generic-vertical", loudness: -14 },
    issues: [],
  });

  /** Mean absolute difference of two images' RGB, 0–255. */
  const diff = async (a: string, b: string) => {
    const [x, y] = await Promise.all([rawPixels(a), rawPixels(b)]);
    expect(x.length).toBe(y.length);
    let s = 0;
    for (let i = 0; i < x.length; i++) s += Math.abs((x[i] ?? 0) - (y[i] ?? 0));
    return s / x.length;
  };

  it("renders every frame exactly as its still, with audio as long as the edit", async () => {
    const s = scene();
    const out = path.join(tmp, "out", "take.final.mp4");
    const seen: number[] = [];
    const r = await renderVideo(s, {
      mode: "final",
      registry,
      out,
      workDir: path.join(tmp, "work-final"),
      onProgress: (p) => seen.push(p.fraction),
    });
    expect(r.issues).toEqual([]);
    expect(r.size).toEqual([216, 384]);
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));

    const { stdout } = await runTool("ffprobe", [
      ...["-v", "error", "-count_frames", "-show_entries"],
      ...["stream=codec_type,nb_read_frames,duration_ts,sample_rate", "-of", "json", out],
    ]);
    const streams = (
      JSON.parse(stdout.toString()) as {
        streams: { codec_type: string; nb_read_frames: string; duration_ts: number }[];
      }
    ).streams;
    expect(streams.find((x) => x.codec_type === "video")?.nb_read_frames).toBe("20");
    const audio = streams.find((x) => x.codec_type === "audio");
    // AAC rounds up to whole 1024-sample packets.
    expect(Math.abs((audio?.duration_ts ?? 0) - sampleAt(20, [30, 1]))).toBeLessThan(1024);

    // Stills of the same frames: before the cut, after it, inside the punch-in, after it.
    const renderer = await openSceneRenderer(s, { registry });
    try {
      for (const f of [2, 9, 10, 13, 17]) {
        const still = path.join(tmp, `still-${f}.png`);
        const frame = path.join(tmp, `video-${f}.png`);
        await renderer.renderFrame(f, still);
        await extractFrame(out, f, s.fps, frame);
        const same = await diff(still, frame);
        expect(same, `frame ${f}`).toBeLessThan(4);
        // A neighbour differs clearly (the pattern moves), so "the same" means this frame.
        const other = path.join(tmp, `video-${f}-next.png`);
        await extractFrame(out, f === 17 ? 16 : f + 1, s.fps, other);
        expect(await diff(still, other), `frame ${f} vs its neighbour`).toBeGreaterThan(same * 2);
      }
    } finally {
      await renderer.close();
    }
  });

  it("stops and leaves nothing behind when cancelled", async () => {
    const ac = new AbortController();
    const out = path.join(tmp, "out", "cancelled.final.mp4");
    const run = renderVideo(scene(), {
      mode: "final",
      registry,
      out,
      workDir: path.join(tmp, "work-cancel"),
      signal: ac.signal,
      onProgress: (p) => {
        if (p.stage === "frames" && p.frame === 3) ac.abort();
      },
    });
    await expect(run).rejects.toThrow();
    const { readdir } = await import("node:fs/promises");
    expect((await readdir(path.dirname(out))).filter((f) => f.startsWith("cancelled"))).toEqual([]);
  });
});
