/**
 * `words`: a word-level transcript in integer source milliseconds (spec §6.2, §6.4), from
 * whisper.cpp with DTW token timestamps.
 *
 * The transcription spike (docs/spikes/transcription.md) found whisper's ordinary timestamps
 * drift by up to a second inside a segment, while DTW times do not: a word's first and last
 * token times sit a steady distance inside the word, so start = first − 173 ms and
 * end = last + 187 ms gives a median boundary error of about 50 ms.
 */
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Word } from "@vyera/schema";
import { runTool } from "../runtime/index.js";
import { ensureModel, MODELS, type ModelSpec } from "../runtime/models.js";
import { writeWav } from "./audio.js";
import { normalisedMedia } from "./normalise.js";
import type { ProbeResult } from "./probe.js";
import type { Analyser } from "./types.js";

export interface WordsResult {
  language: string;
  model: string;
  words: Word[];
  /** The transcript as one string. */
  text: string;
}

/** DTW calibration for a model: how far inside the word its first and last token times sit. */
export interface DtwPreset {
  /** whisper.cpp `--dtw` preset name. */
  preset: string;
  startOffsetMs: number;
  endOffsetMs: number;
}

export const WHISPER_MODEL: ModelSpec = MODELS["whisper-base.en"];
export const WHISPER_DTW: DtwPreset = { preset: "base.en", startOffsetMs: 173, endOffsetMs: 187 };
/** whisper's prompt holds about 224 tokens; leave room. */
const MAX_PROMPT_CHARS = 600;

interface WhisperToken {
  text: string;
  offsets: { from: number; to: number };
  p?: number;
  t_dtw?: number;
}

export interface WhisperJson {
  result?: { language?: string };
  transcription: { tokens?: WhisperToken[] }[];
}

/** Bracketed or parenthesised non-speech, e.g. `[BLANK_AUDIO]`, `(music)`. */
const NON_SPEECH = /^[[(].*[\])]$/;

/**
 * Group whisper tokens into words and time them from DTW. A token that starts with a space
 * starts a new word; word pieces extend the current one; punctuation is attached to the word
 * before it without changing its timing.
 */
export function tokensToWords(json: WhisperJson, dtw: DtwPreset, durationMs: number): Word[] {
  interface Draft {
    text: string;
    first: number;
    last: number;
    p: number[];
  }
  const drafts: Draft[] = [];
  for (const seg of json.transcription) {
    for (const tok of seg.tokens ?? []) {
      if (tok.text.startsWith("[_")) continue; // special tokens: [_BEG_], [_TT_150], ...
      const hasDtw = typeof tok.t_dtw === "number" && tok.t_dtw >= 0;
      const first = hasDtw ? (tok.t_dtw as number) * 10 - dtw.startOffsetMs : tok.offsets.from;
      const last = hasDtw ? (tok.t_dtw as number) * 10 + dtw.endOffsetMs : tok.offsets.to;
      const current = drafts.at(-1);
      if (current && !/[\p{L}\p{N}]/u.test(tok.text) && !NON_SPEECH.test(tok.text.trim())) {
        // Punctuation joins the word before it but says nothing about when speech ends.
        current.text += tok.text.trim();
        continue;
      }
      if (!current || tok.text.startsWith(" ")) {
        drafts.push({
          text: tok.text.trimStart(),
          first,
          last,
          p: tok.p === undefined ? [] : [tok.p],
        });
      } else {
        current.text += tok.text;
        current.last = last;
        if (tok.p !== undefined) current.p.push(tok.p);
      }
    }
  }

  const clamp = (t: number) => Math.max(0, Math.min(durationMs, Math.round(t)));
  const words: Word[] = [];
  for (const d of drafts) {
    const text = d.text.trim();
    if (!text || NON_SPEECH.test(text) || !/[\p{L}\p{N}]/u.test(text)) {
      // Punctuation on its own belongs to the previous word.
      const prev = words.at(-1);
      if (prev && text && !NON_SPEECH.test(text)) prev.text += text;
      continue;
    }
    const word: Word = { text, start: clamp(d.first), end: clamp(d.last) };
    if (d.p.length) {
      word.confidence = Math.round((d.p.reduce((a, b) => a + b, 0) / d.p.length) * 1000) / 1000;
    }
    const prev = words.at(-1);
    if (prev && word.start < prev.end) {
      // Overlapping estimates: meet in the middle, keeping both words non-empty.
      const mid = Math.round((prev.end + word.start) / 2);
      prev.end = Math.max(prev.start, Math.min(mid, word.end));
      word.start = Math.max(prev.end, word.start);
    }
    if (word.end < word.start) word.end = word.start;
    words.push(word);
  }
  return words;
}

export function glossaryPrompt(glossary: readonly string[]): string | undefined {
  let prompt = "";
  for (const term of glossary) {
    const next = prompt ? `${prompt}, ${term}` : term;
    if (next.length > MAX_PROMPT_CHARS) break;
    prompt = next;
  }
  return prompt || undefined;
}

export const wordsAnalyser: Analyser<WordsResult> = {
  name: "words",
  ref: "words@1",
  needs: ["probe", "normalise"],
  settings: (ctx) => ({
    model: WHISPER_MODEL.id,
    sha256: WHISPER_MODEL.sha256,
    language: "en",
    dtw: { ...WHISPER_DTW },
    prompt: glossaryPrompt(ctx.glossary ?? []) ?? null,
  }),
  async run(ctx, workDir) {
    const probe = ctx.input<ProbeResult>("probe").result;
    const empty: WordsResult = { language: "en", model: WHISPER_MODEL.id, words: [], text: "" };
    if (probe.audio.length === 0) return empty;

    const model = await ensureModel(WHISPER_MODEL, {
      signal: ctx.signal,
      onProgress: (r, t) => ctx.onProgress?.(0.3 * (r / t)),
    });
    const wav = path.join(workDir, "audio.wav");
    const base = path.join(workDir, "whisper");
    try {
      await writeWav(normalisedMedia(ctx), wav, 16_000, ctx.signal);
      const prompt = glossaryPrompt(ctx.glossary ?? []);
      const threads = String(Math.max(1, Math.min(4, os.availableParallelism())));
      await runTool(
        "whisper",
        [
          ...["-m", model, "-f", wav, "-l", "en", "-t", threads],
          // CPU, flash attention off: DTW timestamps need both in whisper.cpp 1.9.
          ...["-ng", "-nfa", "--dtw", WHISPER_DTW.preset],
          ...(prompt ? ["--prompt", prompt] : []),
          ...["-ojf", "-of", base, "-np"],
        ],
        {
          signal: ctx.signal,
          onStderr: (chunk) => {
            const m = /progress\s*=\s*(\d+)%/.exec(chunk);
            if (m) ctx.onProgress?.(0.3 + 0.7 * (Number(m[1]) / 100));
          },
        },
      );
      const json = JSON.parse(await readFile(`${base}.json`, "utf8")) as WhisperJson;
      const words = tokensToWords(json, WHISPER_DTW, probe.durationMs);
      ctx.onProgress?.(1);
      return {
        language: json.result?.language ?? "en",
        model: WHISPER_MODEL.id,
        words,
        text: words.map((w) => w.text).join(" "),
      };
    } finally {
      // Intermediate files would only bloat the cache.
      await rm(wav, { force: true });
      await rm(`${base}.json`, { force: true });
    }
  },
};
