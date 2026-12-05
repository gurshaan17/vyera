/**
 * Transcription spike (SPEC §14): median word-boundary error ≤ 80 ms on fixtures, and ≤ 1× real
 * time with the base model on CPU.
 *
 * For each TTS speech fixture (exact word boundaries known), runs whisper.cpp base.en on CPU
 * (`-ng`), groups tokens into words, matches them to the ground truth, and measures boundary
 * error for two strategies:
 *
 *   whisper         token timestamps straight from whisper.cpp
 *   whisper+snap    the same, with each boundary snapped to the nearest speech onset/offset in
 *                   a 10 ms energy envelope (what the `silence` analyser computes anyway)
 *   dtw             whisper.cpp DTW token times (cross-attention alignment). A word's first and
 *                   last token times sit a steady ~180 ms inside the word, so the start is
 *                   d0 − 173 ms and the end d1 + 187 ms. Those two constants were fitted on the
 *                   gapped "samantha" fixture only; every other fixture is held out.
 *   dtw+snap        dtw, then snapped like whisper+snap but within ±120 ms
 *
 * Usage: node transcription/run.ts [--threads 4] [--voices samantha,daniel,karen,...]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  DOWNLOADS,
  decodeAudio,
  ensureDir,
  fixture,
  fmt,
  hardware,
  median,
  OUT,
  percentile,
  run,
} from "../lib/common.ts";

const { values: args } = parseArgs({
  options: {
    threads: { type: "string", default: "4" },
    voices: {
      type: "string",
      default: "samantha,daniel,karen,samantha-tight,daniel-tight,karen-tight",
    },
    model: { type: "string", default: "ggml-base.en.bin" },
  },
});
const outDir = ensureDir(path.join(OUT, "transcription"));
const MODEL = path.join(DOWNLOADS, args.model);

interface TimedWord {
  text: string;
  start: number;
  end: number;
}

interface WhisperToken {
  text: string;
  offsets: { from: number; to: number };
  t_dtw?: number;
}

interface DtwWord extends TimedWord {
  d0: number;
  d1: number;
}

const DTW_START_OFFSET = 173;
const DTW_END_OFFSET = 187;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

/** Run whisper-cli on CPU and group its tokens into words. */
async function transcribe(
  wav16k: string,
  tag: string,
  dtw: boolean,
): Promise<{ words: DtwWord[]; ms: number }> {
  const base = path.join(outDir, dtw ? `${tag}.dtw` : tag);
  // DTW needs flash attention off in whisper.cpp 1.9.
  const extra = dtw ? ["-nfa", "--dtw", args.model.replace(/^ggml-|\.bin$/g, "")] : [];
  const { ms } = await run("whisper-cli", [
    "-m",
    MODEL,
    "-f",
    wav16k,
    "-ng",
    "-t",
    args.threads,
    ...extra,
    "-ojf",
    "-of",
    base,
    "-np",
  ]);
  const json = JSON.parse(
    await import("node:fs/promises").then((fs) => fs.readFile(`${base}.json`, "utf8")),
  ) as {
    transcription: { tokens: WhisperToken[] }[];
  };
  const words: DtwWord[] = [];
  for (const seg of json.transcription) {
    for (const tok of seg.tokens) {
      if (tok.text.startsWith("[_")) continue;
      const t = (tok.t_dtw ?? -1) * 10; // centiseconds → ms
      const startsWord = tok.text.startsWith(" ") || words.length === 0;
      if (startsWord) {
        words.push({
          text: tok.text.trim(),
          start: tok.offsets.from,
          end: tok.offsets.to,
          d0: t,
          d1: t,
        });
      } else {
        const w = words[words.length - 1] as DtwWord;
        w.text += tok.text;
        w.end = tok.offsets.to;
        w.d1 = t;
      }
    }
  }
  return { words: words.filter((w) => norm(w.text) !== ""), ms };
}

/** 10 ms RMS envelope → speech islands [onsetMs, offsetMs]. */
function speechIslands(pcm: Float32Array, rate: number): [number, number][] {
  const hop = rate / 100;
  const rms: number[] = [];
  for (let i = 0; i + hop <= pcm.length; i += hop) {
    let s = 0;
    for (let j = 0; j < hop; j++) s += (pcm[i + j] as number) ** 2;
    rms.push(Math.sqrt(s / hop));
  }
  const peak = Math.max(...rms);
  const thr = peak * 10 ** (-40 / 20);
  const islands: [number, number][] = [];
  let on = -1;
  rms.forEach((v, i) => {
    if (v >= thr && on < 0) on = i;
    if (v < thr && on >= 0) {
      islands.push([on * 10, i * 10]);
      on = -1;
    }
  });
  if (on >= 0) islands.push([on * 10, rms.length * 10]);
  return islands;
}

/** Snap each word's start/end to the nearest island onset/offset within ±window ms. */
function snap(words: TimedWord[], islands: [number, number][], window = 200): TimedWord[] {
  const onsets = islands.map((i) => i[0]);
  const offsets = islands.map((i) => i[1]);
  const nearest = (xs: number[], t: number) => {
    let best = t;
    let bestD = window + 1;
    for (const x of xs) {
      const d = Math.abs(x - t);
      if (d < bestD) {
        best = x;
        bestD = d;
      }
    }
    return best;
  };
  const out = words.map((w) => ({
    ...w,
    start: nearest(onsets, w.start),
    end: nearest(offsets, w.end),
  }));
  // Keep words ordered and non-empty after snapping.
  for (let i = 0; i < out.length; i++) {
    const w = out[i] as TimedWord;
    const prev = out[i - 1];
    if (prev && w.start < prev.end) w.start = prev.end;
    if (w.end <= w.start) w.end = Math.max(w.start + 10, (words[i] as TimedWord).end);
  }
  return out;
}

/** Longest-common-subsequence match on normalised text: pairs of (predicted, truth) indices. */
function align(pred: TimedWord[], truth: TimedWord[]): [number, number][] {
  const n = pred.length;
  const m = truth.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] =
        norm(pred[i]!.text) === norm(truth[j]!.text)
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (norm(pred[i]!.text) === norm(truth[j]!.text)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

interface Score {
  matched: number;
  truthWords: number;
  medianMs: number;
  startMedianMs: number;
  endMedianMs: number;
  p90Ms: number;
}

function score(pred: TimedWord[], truth: TimedWord[]): Score {
  const pairs = align(pred, truth);
  const starts = pairs.map(([p, t]) => Math.abs(pred[p]!.start - truth[t]!.start));
  const ends = pairs.map(([p, t]) => Math.abs(pred[p]!.end - truth[t]!.end));
  const all = [...starts, ...ends];
  return {
    matched: pairs.length,
    truthWords: truth.length,
    medianMs: median(all),
    startMedianMs: median(starts),
    endMedianMs: median(ends),
    p90Ms: percentile(all, 90),
  };
}

const hw = await hardware();
const version = (await run("whisper-cli", ["--version"]).catch(() => ({ stdout: "" }))).stdout;
console.log(JSON.stringify(hw, null, 2));
console.log(`${version.trim()} model=${args.model} threads=${args.threads} (CPU, -ng)`);

const rows: Record<string, unknown>[] = [];
const STRATEGIES = ["whisper", "whisper+snap", "dtw", "dtw+snap"] as const;
const allErrors: Record<string, Record<string, number[]>> = { gapped: {}, tight: {} };
for (const k of Object.keys(allErrors)) for (const st of STRATEGIES) allErrors[k]![st] = [];
for (const voice of args.voices.split(",")) {
  const truthFile = fixture(`speech-${voice}.json`);
  const truth = JSON.parse(
    await import("node:fs/promises").then((fs) => fs.readFile(truthFile, "utf8")),
  ) as { durationMs: number; words: TimedWord[] };
  const wav16k = path.join(outDir, `${voice}.16k.wav`);
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    fixture(`speech-${voice}.wav`),
    "-ar",
    "16000",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    wav16k,
  ]);
  const { words, ms } = await transcribe(wav16k, voice, false);
  const dtwRun = await transcribe(wav16k, voice, true);
  const islands = speechIslands(await decodeAudio(wav16k, 16000), 16000);
  const dtwWords: TimedWord[] = dtwRun.words.map((w) => ({
    text: w.text,
    start: Math.max(0, w.d0 - DTW_START_OFFSET),
    end: w.d1 + DTW_END_OFFSET,
  }));
  const group = voice.endsWith("-tight") ? "tight" : "gapped";
  const variants: [string, TimedWord[], number][] = [
    ["whisper", words, ms],
    ["whisper+snap", snap(words, islands), ms],
    ["dtw", dtwWords, dtwRun.ms],
    ["dtw+snap", snap(dtwWords, islands, 120), dtwRun.ms],
  ];
  for (const [name, pred, runMs] of variants) {
    const rtf = runMs / truth.durationMs;
    const s = score(pred, truth.words);
    const pairs = align(pred, truth.words);
    for (const [p, t] of pairs) {
      allErrors[group]![name]!.push(
        Math.abs(pred[p]!.start - truth.words[t]!.start),
        Math.abs(pred[p]!.end - truth.words[t]!.end),
      );
    }
    rows.push({ voice, strategy: name, rtf, ...s });
    console.log(
      `${voice.padEnd(15)} ${name.padEnd(13)} matched ${s.matched}/${s.truthWords}  ` +
        `median ${fmt(s.medianMs, 0)} ms (start ${fmt(s.startMedianMs, 0)}, end ${fmt(s.endMedianMs, 0)}, p90 ${fmt(s.p90Ms, 0)})  ` +
        `RTF ${fmt(rtf, 3)} (${fmt(runMs / 1000)} s for ${fmt(truth.durationMs / 1000)} s)`,
    );
  }
}
for (const [group, byStrategy] of Object.entries(allErrors)) {
  for (const [name, errs] of Object.entries(byStrategy)) {
    if (errs.length === 0) continue;
    console.log(
      `ALL ${group.padEnd(7)} ${name.padEnd(13)} median ${fmt(median(errs), 0)} ms, ` +
        `p90 ${fmt(percentile(errs, 90), 0)} ms over ${errs.length} boundaries`,
    );
  }
}
writeFileSync(
  path.join(outDir, "report.json"),
  `${JSON.stringify({ hardware: hw, whisper: version.trim(), model: args.model, threads: args.threads, rows }, null, 2)}\n`,
);
