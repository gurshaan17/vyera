import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SCENE_VERSION, type Scene } from "../compose/scene.js";
import { runTool } from "../runtime/index.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg } from "../testing/media.js";
import { MIX_RATE, mixAudio, sampleAt } from "./mix.js";

/** Decoded samples of channel 0 of a WAV. */
async function samples(file: string): Promise<Float32Array> {
  const { stdout } = await runTool("ffmpeg", [
    ...["-v", "error", "-i", file, "-af", "pan=mono|c0=c0", "-f", "f32le", "-"],
  ]);
  return new Float32Array(new Uint8Array(stdout).buffer);
}

/** RMS of a span, in dBFS. */
const rmsDb = (x: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from; i < to; i++) s += (x[i] ?? 0) ** 2;
  return 10 * Math.log10(s / Math.max(1, to - from) + 1e-12);
};

/** Integrated loudness, LUFS. */
async function lufs(file: string): Promise<number> {
  const { stderr } = await runTool("ffmpeg", [
    ...["-v", "info", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"],
  ]);
  const m = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1);
  return Number(m?.[1]);
}

describe("sampleAt", () => {
  it("puts frame boundaries on whole samples", () => {
    expect(sampleAt(0, [30, 1])).toBe(0);
    expect(sampleAt(30, [30, 1])).toBe(48_000);
    expect(sampleAt(1, [30000, 1001])).toBe(1601);
    expect(sampleAt(30000, [30000, 1001])).toBe(48_048_000);
  });
});

describe.runIf(hasFfmpeg())("mixAudio", { timeout: 60_000 }, () => {
  let tmp: string;
  let registry: SkillRegistry;
  let voice: string;

  const ffmpeg = (args: string[]) => runTool("ffmpeg", ["-y", "-v", "error", ...args]);

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-mix-"));
    // "Speech" (a 300 Hz tone) for the first half of every second, silence between; 4 s.
    voice = path.join(tmp, "voice.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "color=c=black:s=64x64:r=30:d=4"],
      ...[
        "-f",
        "lavfi",
        "-i",
        "aevalsrc='if(lt(mod(t\\,1)\\,0.5)\\,0.5*sin(2*PI*300*t)\\,0)':s=48000:d=4",
      ],
      ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", voice],
    ]);
    const skill = path.join(tmp, "skills", "demo");
    await mkdir(path.join(skill, "assets"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=frequency=3000:sample_rate=48000:duration=0.05"],
      path.join(skill, "assets", "click.wav"),
    ]);
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=frequency=110:sample_rate=48000:duration=1.5"],
      path.join(skill, "assets", "bed.wav"),
    ]);
    await writeFile(
      path.join(skill, "manifest.json"),
      JSON.stringify({
        name: "demo",
        version: "0.1.0",
        engine: ">=0.0",
        description: "demo",
        inputs: ["talking-head"],
        license: "Apache-2.0",
        assetLicenses: [{ path: "assets/", license: "CC0-1.0", source: "test" }],
      }),
    );
    await writeFile(path.join(skill, "SKILL.md"), "# demo");
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  const scene = (extra: Partial<Scene>): Scene => ({
    scene: SCENE_VERSION,
    fps: [30, 1],
    size: [64, 64],
    frames: 120,
    source: {
      file: voice,
      frames: 120,
      size: [64, 64],
      matte: null,
      keeps: [{ from: 0, to: 120 }],
    },
    themeRef: "demo/plain",
    theme: {},
    words: [],
    captions: null,
    layers: [],
    camera: [],
    sfx: [],
    music: null,
    needsMatte: false,
    output: { platform: "generic-vertical", loudness: -14 },
    issues: [],
    ...extra,
  });

  const mix = async (s: Scene, name: string, hasAudio = true) => {
    const workDir = path.join(tmp, name);
    await mkdir(workDir, { recursive: true });
    return mixAudio(s, { registry, workDir, hasAudio });
  };

  it("cuts the voice to the kept frames, exactly as long as the edit", async () => {
    // Keep 0.25–0.75 s (speech then silence) and 2.0–2.5 s (speech): 30 frames.
    const s = scene({
      frames: 30,
      source: {
        file: voice,
        frames: 120,
        size: [64, 64],
        matte: null,
        keeps: [
          { from: 8, to: 23 },
          { from: 60, to: 75 },
        ],
      },
    });
    const r = await mix(s, "cut");
    expect(r.samples).toBe(sampleAt(30, [30, 1]));
    const x = await samples(r.file);
    expect(x.length).toBe(r.samples);
    const kept1 = sampleAt(15, [30, 1]);
    // First kept range: speech until 0.5 s of source (frame 15 = 7 frames in), then silence.
    expect(rmsDb(x, 0.02 * MIX_RATE, sampleAt(6, [30, 1]))).toBeGreaterThan(-30);
    expect(rmsDb(x, sampleAt(8, [30, 1]), kept1 - 400)).toBeLessThan(-60);
    // Second kept range is all speech.
    expect(rmsDb(x, kept1 + 400, x.length - 400)).toBeGreaterThan(-30);
    expect(r.loudness.target).toBe(-14);
  });

  it("normalises to the platform loudness", async () => {
    const r = await mix(scene({ output: { platform: "x", loudness: -16 } }), "loud");
    expect(r.loudness.measured).not.toBeNull();
    expect(Math.abs((await lufs(r.file)) + 16)).toBeLessThan(1);
  });

  it("puts each sound effect on its frame", async () => {
    // Over the silent half of the first second.
    const s = scene({
      frames: 30,
      source: {
        file: voice,
        frames: 120,
        size: [64, 64],
        matte: null,
        keeps: [{ from: 15, to: 45 }],
      },
      sfx: [{ at: 9, cue: "click", asset: "asset:demo/assets/click.wav", gainDb: 0 }],
    });
    const r = await mix(s, "sfx");
    const x = await samples(r.file);
    const at = sampleAt(9, [30, 1]);
    const onset = x.findIndex((v, i) => i > 400 && i < sampleAt(14, [30, 1]) && Math.abs(v) > 0.01);
    expect(Math.abs(onset - at)).toBeLessThanOrEqual(48);
    expect(r.issues).toEqual([]);
  });

  it("loops music to length and ducks it under the voice", async () => {
    const music = (duck: boolean) =>
      scene({ music: { mood: "calm", asset: "asset:demo/assets/bed.wav", gainDb: -6, duck } });
    const ducked = await samples((await mix(music(true), "duck")).file);
    const flat = await samples((await mix(music(false), "flat")).file);
    // Silence in the voice from 2.5 to 3 s: only music there. Speech from 2 to 2.5 s.
    const ratio = (x: Float32Array) =>
      rmsDb(x, 2.55 * MIX_RATE, 2.95 * MIX_RATE) - rmsDb(x, 2.05 * MIX_RATE, 2.45 * MIX_RATE);
    // Music looped past its 1.5 s: still playing in the voice's gap at 1.5–2 s.
    expect(rmsDb(flat, 1.55 * MIX_RATE, 1.95 * MIX_RATE)).toBeGreaterThan(-40);
    // And faded out by the end.
    expect(rmsDb(flat, flat.length - 480, flat.length)).toBeLessThan(-60);
    // Under speech the music drops when ducked, so speech stands further above the gaps.
    expect(ratio(ducked)).toBeLessThan(ratio(flat));
  });

  it("reports missing assets and still mixes", async () => {
    const r = await mix(
      scene({ sfx: [{ at: 3, cue: "boom", asset: "asset:demo/assets/none.wav", gainDb: 0 }] }),
      "missing",
    );
    expect(r.issues.map((i) => i.where)).toEqual(["/decisions/sfx"]);
    expect((await samples(r.file)).length).toBe(r.samples);
  });

  it("makes silence of the right length for a clip without audio", async () => {
    const r = await mix(scene({}), "silent", false);
    expect(r.loudness.measured).toBeNull();
    const x = await samples(r.file);
    expect(x.length).toBe(sampleAt(120, [30, 1]));
    expect(x.every((v) => v === 0)).toBe(true);
  });
});
