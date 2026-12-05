/**
 * Generates every synthetic fixture the Milestone 0 spikes need, deterministically.
 * Real footage and models are downloaded by fixtures/download.sh.
 * Needs ffmpeg on PATH; the speech fixtures need macOS `say`.
 *
 *   flash-30.mp4      12 s, 30 fps CFR. A white flash frame and an audio click together every 2 s.
 *   flash-ntsc.mp4    The same at 30000/1001 fps.
 *   flash-vfr.mp4     flash-30 with every 7th frame dropped, timestamps kept (phone-style VFR).
 *   flash-offset.mov  flash-30, but the audio stream starts 200 ms after the video in the
 *                     container (edit-list style offset). Presentation stays in sync.
 *   subject.mp4       30 s, 1080×1920, 30 fps stand-in "speaker" (test pattern + tone).
 *   matte.mkv         30 s gray alpha for subject.mp4: a moving rounded block. Lossless FFV1.
 *   speech-*.wav      ~45 s of TTS speech built word by word, with exact word boundaries in
 *   speech-*.json     the matching JSON (the ground truth for the transcription spike). Each
 *                     voice also gets a `-tight` variant with the words butted together.
 */
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodeAudio, ensureDir, FIXTURES, run } from "../lib/common.ts";

ensureDir(FIXTURES);
const at = (name: string) => path.join(FIXTURES, name);

/** Flash frames: n = 45 + 60k. */
const FLASH_FRAMES = [45, 105, 165, 225, 285, 345];
const flashEnable = FLASH_FRAMES.map((n) => `eq(n\\,${n})`).join("+");

async function flash(name: string, rate: string, clickExpr: string): Promise<void> {
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=1080x1920:r=${rate}:d=12,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='${flashEnable}'`,
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='0.8*sin(2*PI*2000*t)*${clickExpr}':s=48000:d=12`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    at(name),
  ]);
}

async function flashFixtures(): Promise<void> {
  // 10 ms 2 kHz burst starting exactly on each flash frame's presentation time.
  await flash("flash-30.mp4", "30", "lt(mod(t+0.5\\,2)\\,0.01)*gte(t\\,1.4)");
  // At 30000/1001 the k-th flash is at (45 + 60k)·1001/30000 = 1.5015 + 2.002k seconds.
  await flash("flash-ntsc.mp4", "30000/1001", "lt(mod(t+0.5005\\,2.002)\\,0.01)*gte(t\\,1.4)");

  const keepFlash = FLASH_FRAMES.map((n) => `eq(n\\,${n})`).join("+");
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    at("flash-30.mp4"),
    "-vf",
    `select='not(eq(mod(n\\,7)\\,5))+${keepFlash}'`,
    "-fps_mode",
    "passthrough",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "copy",
    at("flash-vfr.mp4"),
  ]);

  // Audio stream delayed 200 ms in the container; its content is trimmed by the same 200 ms,
  // so a player that honours start times stays in sync and one that ignores them drifts.
  // Trim to a separate file first, then mux with stream copy: re-encoding while muxing would
  // let ffmpeg normalise the offset away.
  const trimmed = at("flash-offset-audio.m4a");
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-ss",
    "0.2",
    "-i",
    at("flash-30.mp4"),
    "-vn",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    trimmed,
  ]);
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    at("flash-30.mp4"),
    "-itsoffset",
    "0.2",
    "-i",
    trimmed,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c",
    "copy",
    at("flash-offset.mov"),
  ]);
  rmSync(trimmed);
}

async function subjectFixtures(): Promise<void> {
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=1080x1920:r=30:d=30",
    "-f",
    "lavfi",
    "-i",
    "sine=f=220:r=48000:d=30",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    at("subject.mp4"),
  ]);
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=1080x1920:r=30:d=30,format=gray," +
      "drawbox=x='240+160*sin(t*0.9)':y=520:w=600:h=1400:color=white:t=fill," +
      "gblur=sigma=6,lut=c0=clip(val*255/235\\,0\\,255)",
    "-c:v",
    "ffv1",
    "-pix_fmt",
    "gray",
    at("matte.mkv"),
  ]);
}

/** Small seeded PRNG (mulberry32) so fixtures are identical on every machine. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PASSAGE = `Most people never edit their videos because the tools feel slow and complicated.
  Today I want to show you a different way. You record one take, you hand it to your assistant,
  and a minute later you get back a finished short with captions, music and movement. Nothing
  leaves your computer, there is no account to create, and every part of the engine is open for
  you to read and change. If you want a new look, you write one small file and share it with
  everyone else.`
  .replace(/\s+/g, " ")
  .trim()
  .split(" ");

const RATE = 48000;
const THRESHOLD = 10 ** (-40 / 20); // -40 dBFS

/** Synthesise each word of the passage on its own and trim it to the -40 dBFS edges. */
async function synthWords(voice: string, slug: string): Promise<Float32Array[]> {
  const tmp = ensureDir(path.join(FIXTURES, "tmp"));
  const words: Float32Array[] = [];
  for (const [i, raw] of PASSAGE.entries()) {
    const file = path.join(tmp, `${slug}-${i}.aiff`);
    await run("say", ["-v", voice, "-o", file, raw.replace(/[.,]/g, "")]);
    const pcm = await decodeAudio(file, RATE);
    let first = 0;
    let last = pcm.length - 1;
    while (first < pcm.length && Math.abs(pcm[first] as number) < THRESHOLD) first++;
    while (last > first && Math.abs(pcm[last] as number) < THRESHOLD) last--;
    words.push(pcm.slice(first, last + 1));
  }
  return words;
}

/** Lay the words out with the given gaps (seconds) and write the WAV plus its ground truth. */
async function assemble(
  voice: string,
  name: string,
  words: Float32Array[],
  gap: (raw: string) => number,
): Promise<void> {
  const chunks: Float32Array[] = [];
  const truth: { text: string; start: number; end: number }[] = [];
  let cursor = Math.round(0.3 * RATE);
  chunks.push(new Float32Array(cursor));
  for (const [i, raw] of PASSAGE.entries()) {
    const word = words[i] as Float32Array;
    truth.push({
      text: raw,
      start: Math.round((cursor / RATE) * 1000),
      end: Math.round(((cursor + word.length) / RATE) * 1000),
    });
    chunks.push(word);
    cursor += word.length;
    const g = Math.round(gap(raw) * RATE);
    chunks.push(new Float32Array(g));
    cursor += g;
  }
  chunks.push(new Float32Array(Math.round(0.5 * RATE)));

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  await run(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "f32le",
      "-ar",
      String(RATE),
      "-ac",
      "1",
      "-i",
      "-",
      "-c:a",
      "pcm_s16le",
      at(`speech-${name}.wav`),
    ],
    { input: Buffer.from(all.buffer) },
  );
  writeFileSync(
    at(`speech-${name}.json`),
    `${JSON.stringify({ voice, durationMs: Math.round((total / RATE) * 1000), words: truth }, null, 2)}\n`,
  );
}

async function speechFixture(voice: string, slug: string, seed: number): Promise<void> {
  const words = await synthWords(voice, slug);
  // Gapped: short pauses between words, longer after punctuation.
  const r1 = prng(seed);
  await assemble(voice, slug, words, (raw) =>
    /[.,]$/.test(raw) ? 0.25 + r1() * 0.25 : 0.02 + r1() * 0.12,
  );
  // Tight: words butted together (0–10 ms) so there is no silence to snap to inside a phrase.
  const r2 = prng(seed + 100);
  await assemble(voice, `${slug}-tight`, words, (raw) =>
    /[.,]$/.test(raw) ? 0.12 + r2() * 0.08 : r2() * 0.01,
  );
}

const only = process.argv[2];
const t0 = performance.now();
if (!only || only === "flash") await flashFixtures();
if (!only || only === "subject") await subjectFixtures();
if (!only || only === "speech") {
  await speechFixture("Samantha", "samantha", 1);
  await speechFixture("Daniel", "daniel", 2);
  await speechFixture("Karen", "karen", 3);
  rmSync(path.join(FIXTURES, "tmp"), { recursive: true, force: true });
}
console.log(`fixtures written to ${FIXTURES} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
