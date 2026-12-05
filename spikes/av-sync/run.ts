/**
 * A/V sync spike (SPEC §14): audio-visual offset ≤ 1 frame on the flash/clap fixtures.
 *
 * Every fixture goes through the same stages the engine will use, with video and audio
 * processed in separate ffmpeg calls (the renderer and the mixer are separate in SPEC §6.1):
 *
 *   1. probe      fps, VFR, per-stream start times
 *   2. normalise  CFR video at the project timebase with the `fps` filter (each frame goes to the
 *                 nearest output slot); PCM audio padded or trimmed so that sample 0 is video
 *                 time 0 (`aresample=async=1:first_pts=0`). The muxer-level `-fps_mode cfr` is
 *                 also run for comparison: it tolerates up to a frame of drift on VFR input.
 *   3. cut        keep ranges in frames, via @vyera/core's CutMap. Video uses trim by frame,
 *                 audio uses atrim by sample at floor(frame · 48000 · den / num)
 *   4. render     subject composited over a background with a full matte (same filter path as
 *                 the render spike)
 *   5. mix        voice + a quiet music bed, loudness-normalised
 *   6. mux        H.264 + AAC in MP4
 *
 * Measured like a player: flash times from video frame timestamps, click onsets from audio
 * samples plus the audio stream's start time. Expected flash positions on the cut timeline come
 * from CutMap, so the cuts themselves are checked to the frame as well.
 *
 * A "naive" path extracts the audio on its own without step 2's alignment, to show the test
 * catches the classic container-offset bug.
 */
import path from "node:path";
import { CutMap } from "@vyera/core";
import {
  decodeAudio,
  ensureDir,
  ffprobe,
  fixture,
  fmt,
  hardware,
  OUT,
  run,
  runBytes,
} from "../lib/common.ts";

type Fps = [number, number];
const outDir = ensureDir(path.join(OUT, "av-sync"));
const RATE = 48000;

/** Source flash frames in the fixtures: n = 45 + 60k. */
const FLASHES = [45, 105, 165, 225, 285, 345];
/** Cuts that remove material between flashes, so every flash shifts by a different amount. */
const KEEPS = [
  { from: 0, to: 60 },
  { from: 90, to: 120 },
  { from: 150, to: 190 },
  { from: 212, to: 300 },
  { from: 331, to: 358 },
];

interface StreamInfo {
  codec_type: string;
  r_frame_rate: string;
  avg_frame_rate: string;
  start_time?: string;
}

async function probe(file: string) {
  const info = (await ffprobe(file)) as { streams: StreamInfo[] };
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  if (!v || !a) throw new Error(`${file}: needs one video and one audio stream`);
  const rate = (r: string) => r.split("/").map(Number) as Fps;
  const r = rate(v.r_frame_rate);
  const avg = rate(v.avg_frame_rate);
  // VFR when the average rate differs from the nominal rate.
  const vfr = Math.abs(r[0] / r[1] - avg[0] / avg[1]) > 0.01;
  // Project timebase: the nominal rate, snapped to the common rational rates.
  const nominal = r[0] / r[1];
  const fps: Fps =
    Math.abs(nominal - 30000 / 1001) < 0.01 ? [30000, 1001] : [Math.round(nominal), 1];
  return {
    fps,
    vfr,
    videoStart: Number(v.start_time ?? 0),
    audioStart: Number(a.start_time ?? 0),
  };
}

const ffmpeg = (args: string[]) => run("ffmpeg", ["-y", "-v", "error", ...args]);

type Normaliser = "fps-filter" | "fps-mode-cfr";

async function normalise(src: string, fps: Fps, out: string, how: Normaliser): Promise<void> {
  const video =
    how === "fps-filter"
      ? ["-vf", `fps=${fps[0]}/${fps[1]}`, "-fps_mode", "passthrough"]
      : ["-fps_mode", "cfr", "-r", `${fps[0]}/${fps[1]}`];
  await ffmpeg([
    "-i",
    src,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    ...video,
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-af",
    `aresample=${RATE}:async=1:first_pts=0`,
    "-c:a",
    "pcm_s16le",
    out,
  ]);
}

/** Video through keep ranges, by frame index. */
async function cutVideo(src: string, map: CutMap, fps: Fps, out: string): Promise<void> {
  const parts = map.keeps.map(
    (k, i) => `[0:v]trim=start_frame=${k.from}:end_frame=${k.to},setpts=PTS-STARTPTS[v${i}]`,
  );
  const n = map.keeps.length;
  await ffmpeg([
    "-i",
    src,
    "-filter_complex",
    `${parts.join(";")};${map.keeps.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0,` +
      `fps=${fps[0]}/${fps[1]}[v]`,
    "-map",
    "[v]",
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "veryfast",
    out,
  ]);
}

/** Audio through the same keep ranges, by sample: boundary(f) = floor(f · 48000 · den / num). */
async function cutAudio(src: string, map: CutMap, fps: Fps, out: string): Promise<void> {
  const sample = (f: number) => Math.floor((f * RATE * fps[1]) / fps[0]);
  const parts = map.keeps.map(
    (k, i) =>
      `[0:a]atrim=start_sample=${sample(k.from)}:end_sample=${sample(k.to)},asetpts=PTS-STARTPTS[a${i}]`,
  );
  const n = map.keeps.length;
  await ffmpeg([
    "-i",
    src,
    "-filter_complex",
    `${parts.join(";")};${map.keeps.map((_, i) => `[a${i}]`).join("")}concat=n=${n}:v=0:a=1[a]`,
    "-map",
    "[a]",
    "-c:a",
    "pcm_s16le",
    out,
  ]);
}

/** Render stage stand-in: same composite filter as the render spike, full matte, no fg. */
async function render(video: string, fps: Fps, out: string): Promise<void> {
  await ffmpeg([
    "-i",
    video,
    "-f",
    "lavfi",
    "-i",
    `color=c=0x1b263b:s=1080x1920:r=${fps[0]}/${fps[1]}`,
    "-filter_complex",
    "[0:v]format=rgba,split[s][m];[m]format=gray,lut=c0=255[mm];[s][mm]alphamerge[sa];" +
      "[1:v][sa]overlay=shortest=1:format=auto,format=yuv420p[v]",
    "-map",
    "[v]",
    "-c:v",
    "libx264",
    "-crf",
    "18",
    "-preset",
    "veryfast",
    out,
  ]);
}

/** Mixer stand-in: voice + quiet music bed, loudness-normalised, resampled back to 48 kHz. */
async function mix(voice: string, out: string): Promise<void> {
  await ffmpeg([
    "-i",
    voice,
    "-f",
    "lavfi",
    "-i",
    `sine=f=110:r=${RATE}`,
    "-filter_complex",
    "[1:a]volume=0.02[bed];[0:a][bed]amix=inputs=2:duration=first:normalize=0," +
      `loudnorm=I=-14:TP=-1:LRA=11,aresample=${RATE}[a]`,
    "-map",
    "[a]",
    "-c:a",
    "pcm_s16le",
    out,
  ]);
}

async function mux(video: string, audio: string, out: string): Promise<void> {
  await ffmpeg([
    "-i",
    video,
    "-i",
    audio,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    out,
  ]);
}

/**
 * Flash onsets: frames whose mean luma is high and whose previous frame was not, at their
 * presentation timestamps. (A VFR source can legitimately hold a flash for two CFR frames.)
 */
async function flashTimes(file: string): Promise<{ time: number; index: number }[]> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "frame=best_effort_timestamp_time",
    "-of",
    "csv=p=0",
    file,
  ]);
  const times = stdout.trim().split("\n").map(Number);
  const raw = await runBytes("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-map",
    "0:v:0",
    "-vf",
    "scale=16:16,format=gray",
    "-fps_mode",
    "passthrough",
    "-f",
    "rawvideo",
    "-",
  ]);
  const out: { time: number; index: number }[] = [];
  let prevBright = false;
  for (let i = 0; i * 256 < raw.length; i++) {
    let sum = 0;
    for (let j = 0; j < 256; j++) sum += raw[i * 256 + j] as number;
    const bright = sum / 256 > 128;
    if (bright && !prevBright) out.push({ time: times[i] ?? Number.NaN, index: i });
    prevBright = bright;
  }
  return out;
}

/** Click onsets (s): first sample over threshold after ≥ 100 ms of quiet, plus stream start. */
async function clickTimes(file: string, honourStart = true): Promise<number[]> {
  const pcm = await decodeAudio(file, RATE);
  const info = (await ffprobe(file)) as { streams: StreamInfo[] };
  const start = honourStart
    ? Number(info.streams.find((s) => s.codec_type === "audio")?.start_time ?? 0)
    : 0;
  let peak = 0;
  for (const v of pcm) peak = Math.max(peak, Math.abs(v));
  const thr = peak * 0.3;
  const out: number[] = [];
  let quiet = RATE;
  for (let i = 0; i < pcm.length; i++) {
    if (Math.abs(pcm[i] as number) >= thr) {
      if (quiet >= RATE / 10) out.push(start + i / RATE);
      quiet = 0;
    } else quiet++;
  }
  return out;
}

interface Measure {
  pairs: number;
  maxOffsetFrames: number;
  offsetsFrames: number[];
}

function pairUp(flashes: number[], clicks: number[], fps: Fps): Measure {
  const frame = fps[1] / fps[0];
  const offsets = flashes.map((f) => {
    let best = Number.POSITIVE_INFINITY;
    for (const c of clicks) if (Math.abs(c - f) < Math.abs(best)) best = c - f;
    return best / frame;
  });
  return {
    pairs: offsets.length,
    maxOffsetFrames: Math.max(...offsets.map(Math.abs)),
    offsetsFrames: offsets.map((o) => Math.round(o * 100) / 100),
  };
}

const hw = await hardware();
console.log(JSON.stringify(hw, null, 2));

let allPass = true;
for (const name of ["flash-30.mp4", "flash-ntsc.mp4", "flash-vfr.mp4", "flash-offset.mov"]) {
  const src = fixture(name);
  const base = path.join(outDir, name.replace(/\.\w+$/, ""));
  const p = await probe(src);
  const map = new CutMap(KEEPS);

  // Source, measured as a player would.
  const srcMeasure = pairUp(
    (await flashTimes(src)).map((f) => f.time),
    await clickTimes(src),
    p.fps,
  );

  const results: Record<Normaliser, { m: Measure; flashes: number[]; exact: boolean; s: number }> =
    {} as never;
  // Where CutMap says each surviving flash should land on the edited timeline.
  const expected = FLASHES.map((f) => map.sourceToTimeline(f)).filter((f) => f !== null);
  for (const how of ["fps-filter", "fps-mode-cfr"] as Normaliser[]) {
    const b = `${base}.${how}`;
    const t0 = performance.now();
    await normalise(src, p.fps, `${b}.mezz.mov`, how);
    await cutVideo(`${b}.mezz.mov`, map, p.fps, `${b}.cut.mp4`);
    await cutAudio(`${b}.mezz.mov`, map, p.fps, `${b}.cut.wav`);
    await render(`${b}.cut.mp4`, p.fps, `${b}.render.mp4`);
    await mix(`${b}.cut.wav`, `${b}.mix.wav`);
    await mux(`${b}.render.mp4`, `${b}.mix.wav`, `${b}.final.mp4`);
    const s = (performance.now() - t0) / 1000;
    const flashes = await flashTimes(`${b}.final.mp4`);
    const m = pairUp(
      flashes.map((f) => f.time),
      await clickTimes(`${b}.final.mp4`),
      p.fps,
    );
    const exact =
      flashes.length === expected.length && flashes.every((f, i) => f.index === expected[i]);
    results[how] = { m, flashes: flashes.map((f) => f.index), exact, s };
  }

  // Naive path: audio extracted on its own, ignoring the container's start offset.
  await ffmpeg(["-i", src, "-map", "0:a:0", "-c:a", "pcm_s16le", `${base}.naive.wav`]);
  const naive = pairUp(
    (await flashTimes(src)).map((f) => f.time),
    await clickTimes(`${base}.naive.wav`, false),
    p.fps,
  );

  const chosen = results["fps-filter"];
  const pass = chosen.m.maxOffsetFrames <= 1 && chosen.exact;
  allPass &&= pass;
  console.log(
    `\n${name}  fps ${p.fps.join("/")}${p.vfr ? " (VFR source)" : ""}  ` +
      `audio start ${fmt(p.audioStart, 3)} s, video start ${fmt(p.videoStart, 3)} s`,
  );
  console.log(
    `  source        max |offset| ${fmt(srcMeasure.maxOffsetFrames, 2)} frames  ${JSON.stringify(srcMeasure.offsetsFrames)}`,
  );
  for (const [how, r] of Object.entries(results)) {
    console.log(
      `  ${how.padEnd(13)} max |offset| ${fmt(r.m.maxOffsetFrames, 2)} frames  ${JSON.stringify(r.m.offsetsFrames)}  ` +
        `flash frames ${JSON.stringify(r.flashes)}${r.exact ? " = CutMap" : ` ≠ CutMap ${JSON.stringify(expected)}`}  ` +
        `${fmt(r.s)} s${how === "fps-filter" ? `  ${pass ? "PASS" : "FAIL"}` : ""}`,
    );
  }
  console.log(
    `  naive audio   max |offset| ${fmt(naive.maxOffsetFrames, 2)} frames  ${JSON.stringify(naive.offsetsFrames)}`,
  );
}
console.log(`\n${allPass ? "ALL PASS" : "SOME FAILED"}`);
