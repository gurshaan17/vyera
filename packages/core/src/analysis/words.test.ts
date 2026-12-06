import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Word } from "@vyera/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findTool } from "../runtime/index.js";
import { AnalysisCache } from "./cache.js";
import { parseGlossary } from "./glossary.js";
import { runAnalyses } from "./planner.js";
import type { AnalysisContext } from "./types.js";
import {
  glossaryPrompt,
  tokensToWords,
  WHISPER_DTW,
  type WordsResult,
  wordsAnalyser,
} from "./words.js";

const tok = (text: string, dtw: number, p = 0.9) => ({
  text,
  offsets: { from: 0, to: 0 },
  p,
  t_dtw: dtw,
});

describe("tokensToWords", () => {
  it("groups pieces and punctuation, and times words from DTW", () => {
    const words = tokensToWords(
      {
        transcription: [
          {
            tokens: [
              tok("[_BEG_]", -1),
              tok(" Hello", 50),
              tok(",", 60),
              tok(" Vy", 100, 0.5),
              tok("era", 120, 0.7),
            ],
          },
          { tokens: [tok(" [BLANK_AUDIO]", 200), tok(" ok", 300), tok(" .", 310)] },
        ],
      },
      WHISPER_DTW,
      10_000,
    );
    expect(words).toEqual([
      // 500 − 173 = 327 and 500 + 187 = 687; punctuation does not move the end.
      { text: "Hello,", start: 327, end: 687, confidence: 0.9 },
      { text: "Vyera", start: 827, end: 1387, confidence: 0.6 },
      { text: "ok.", start: 2827, end: 3187, confidence: 0.9 },
    ]);
  });

  it("resolves overlaps and clamps to the clip", () => {
    const words = tokensToWords(
      { transcription: [{ tokens: [tok(" a", 2), tok(" b", 10), tok(" c", 99)] }] },
      WHISPER_DTW,
      1000,
    );
    // a: [0, 207) clamped, b: [−73→0, 287) overlaps a → meet at the middle.
    for (let i = 1; i < words.length; i++) {
      expect(words[i]?.start).toBeGreaterThanOrEqual(words[i - 1]?.end ?? 0);
    }
    expect(words.every((w) => w.start >= 0 && w.end <= 1000 && w.end >= w.start)).toBe(true);
  });

  it("falls back to segment offsets without DTW", () => {
    const words = tokensToWords(
      { transcription: [{ tokens: [{ text: " hi", offsets: { from: 100, to: 400 } }] }] },
      WHISPER_DTW,
      1000,
    );
    expect(words).toEqual([{ text: "hi", start: 100, end: 400 }]);
  });
});

describe("glossary", () => {
  it("parses lines and comments, and caps the prompt", () => {
    expect(parseGlossary("Vyera\n# a comment\n  Kubernetes  # k8s\n\nVyera\r\nPeterL1n")).toEqual([
      "Vyera",
      "Kubernetes",
      "PeterL1n",
    ]);
    expect(glossaryPrompt([])).toBeUndefined();
    expect(glossaryPrompt(["a", "b"])).toBe("a, b");
    expect(glossaryPrompt(Array(500).fill("term")).length).toBeLessThanOrEqual(600);
  });

  it("is part of the cache key", () => {
    const ctx = (glossary: string[]) => ({ glossary }) as unknown as AnalysisContext;
    expect(wordsAnalyser.settings?.(ctx([]))).not.toEqual(wordsAnalyser.settings?.(ctx(["Vyera"])));
  });
});

// Real transcription needs whisper.cpp and the base.en model; the spike fixtures provide
// speech with exact word boundaries (`pnpm --filter @vyera/spikes fixtures`).
const spikes = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../spikes/.fixtures",
);
const spikeModel = path.join(spikes, "downloads", "ggml-base.en.bin");
const fixture = path.join(spikes, "speech-daniel-tight.wav");
const canTranscribe = (() => {
  try {
    findTool("whisper");
    return existsSync(spikeModel) && existsSync(fixture);
  } catch {
    return false;
  }
})();

describe.runIf(canTranscribe)("wordsAnalyser on held-out speech", () => {
  let tmp: string;
  const saved = process.env.VYERA_HOME;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-words-"));
    await mkdir(path.join(tmp, "models"));
    await symlink(spikeModel, path.join(tmp, "models", "ggml-base.en.bin"));
    process.env.VYERA_HOME = tmp;
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.VYERA_HOME;
    else process.env.VYERA_HOME = saved;
    await rm(tmp, { recursive: true, force: true });
  });

  it("meets the 80 ms median boundary target", async () => {
    const runs = await runAnalyses({
      source: fixture,
      sha256: createHash("sha256").update(fixture).digest("hex"),
      fps: [30, 1],
      cache: new AnalysisCache(path.join(tmp, "cache")),
      needs: ["words"],
    });
    const result = runs.get("words")?.entry.result as WordsResult;
    const truth = (
      JSON.parse(await readFile(fixture.replace(/\.wav$/, ".json"), "utf8")) as { words: Word[] }
    ).words;
    const pairs = align(result.words, truth);
    expect(pairs.length / truth.length).toBeGreaterThan(0.95);
    const errors = pairs.flatMap(([p, t]) => [
      Math.abs(p.start - t.start),
      Math.abs(p.end - t.end),
    ]);
    errors.sort((a, b) => a - b);
    expect(errors[errors.length >> 1]).toBeLessThanOrEqual(80);
  }, 120_000);
});

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

/** Longest common subsequence on normalised text. */
function align(pred: Word[], truth: Word[]): [Word, Word][] {
  const p = pred.map((w) => norm(w.text));
  const t = truth.map((w) => norm(w.text));
  const m = t.length;
  const dp = new Int32Array((p.length + 1) * (m + 1));
  const at = (i: number, j: number) => dp[i * (m + 1) + j] ?? 0;
  for (let i = p.length - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] =
        p[i] === t[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const pairs: [Word, Word][] = [];
  let i = 0;
  let j = 0;
  while (i < p.length && j < m) {
    if (p[i] === t[j]) pairs.push([pred[i++] as Word, truth[j++] as Word]);
    else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return pairs;
}
