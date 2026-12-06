/**
 * `silence`: where the speaker talks and where they pause, plus a loudness envelope
 * (spec §6.2). Skills use it to cut dead air; `words` uses it to tidy phrase edges.
 *
 * The level is a 10 ms RMS envelope in dBFS. The speech threshold adapts to the clip: it sits
 * a little above the noise floor, but never more than 35 dB below the loud parts and never
 * closer than 12 dB to them, so it works for quiet rooms and noisy ones alike. Below −70 dBFS
 * nothing counts as speech.
 */

import { streamPcm } from "./audio.js";
import { normalisedMedia } from "./normalise.js";
import type { ProbeResult } from "./probe.js";
import type { Analyser } from "./types.js";

export interface Span {
  /** Milliseconds of source time, half-open. */
  start: number;
  end: number;
}

export interface SilenceSettings {
  /** Fixed speech threshold in dBFS; adaptive when omitted. */
  thresholdDb?: number;
  /** Pauses shorter than this are part of speech. */
  minSilenceMs: number;
  /** Bursts shorter than this (clicks, pops) are not speech. */
  minSpeechMs: number;
}

export interface SilenceResult {
  hopMs: number;
  durationMs: number;
  /** RMS level per hop, in whole dBFS (−100 for digital silence). */
  envelope: number[];
  thresholdDb: number;
  noiseFloorDb: number;
  peakDb: number;
  speech: Span[];
  silence: Span[];
}

export const DEFAULT_SILENCE_SETTINGS: SilenceSettings = { minSilenceMs: 200, minSpeechMs: 60 };
const RATE = 16_000;
const HOP_MS = 10;
const HOP = (RATE * HOP_MS) / 1000;
const FLOOR_DB = -100;
const MIN_SPEECH_DB = -70;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return FLOOR_DB;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] as number;
}

export function adaptiveThreshold(envelope: number[]): {
  thresholdDb: number;
  noiseFloorDb: number;
  peakDb: number;
} {
  const sorted = [...envelope].sort((a, b) => a - b);
  const noiseFloorDb = percentile(sorted, 5);
  const loud = percentile(sorted, 95);
  const peakDb = sorted.at(-1) ?? FLOOR_DB;
  const adaptive = Math.min(loud - 12, Math.max(noiseFloorDb + 6, loud - 35));
  // Nothing this quiet is speech, however silent the rest of the clip is.
  const thresholdDb = Math.max(MIN_SPEECH_DB, adaptive);
  return { thresholdDb, noiseFloorDb, peakDb };
}

/** Speech spans from an envelope, with short pauses bridged and short bursts dropped. */
export function speechSpans(envelope: number[], thresholdDb: number, s: SilenceSettings): Span[] {
  const raw: Span[] = [];
  let on = -1;
  envelope.forEach((db, i) => {
    if (db >= thresholdDb && on < 0) on = i;
    if (db < thresholdDb && on >= 0) {
      raw.push({ start: on * HOP_MS, end: i * HOP_MS });
      on = -1;
    }
  });
  if (on >= 0) raw.push({ start: on * HOP_MS, end: envelope.length * HOP_MS });

  const bridged: Span[] = [];
  for (const span of raw) {
    const last = bridged.at(-1);
    if (last && span.start - last.end < s.minSilenceMs) last.end = span.end;
    else bridged.push({ ...span });
  }
  return bridged.filter((x) => x.end - x.start >= s.minSpeechMs);
}

export function complement(spans: Span[], durationMs: number): Span[] {
  const out: Span[] = [];
  let t = 0;
  for (const s of spans) {
    if (s.start > t) out.push({ start: t, end: s.start });
    t = Math.max(t, s.end);
  }
  if (durationMs > t) out.push({ start: t, end: durationMs });
  return out;
}

/** Compute the envelope of a file's audio. */
export async function envelopeOf(file: string, signal?: AbortSignal): Promise<number[]> {
  const envelope: number[] = [];
  let sum = 0;
  let n = 0;
  await streamPcm(
    file,
    RATE,
    (samples) => {
      for (const x of samples) {
        sum += x * x;
        if (++n === HOP) {
          const rms = Math.sqrt(sum / HOP);
          envelope.push(rms > 0 ? Math.max(FLOOR_DB, Math.round(20 * Math.log10(rms))) : FLOOR_DB);
          sum = 0;
          n = 0;
        }
      }
    },
    signal,
  );
  return envelope;
}

export function analyseEnvelope(
  envelope: number[],
  settings: SilenceSettings = DEFAULT_SILENCE_SETTINGS,
): SilenceResult {
  const levels = adaptiveThreshold(envelope);
  const thresholdDb = settings.thresholdDb ?? levels.thresholdDb;
  const durationMs = envelope.length * HOP_MS;
  const speech = envelope.length ? speechSpans(envelope, thresholdDb, settings) : [];
  return {
    hopMs: HOP_MS,
    durationMs,
    envelope,
    ...levels,
    thresholdDb,
    speech,
    silence: complement(speech, durationMs),
  };
}

export const silenceAnalyser: Analyser<SilenceResult> = {
  name: "silence",
  ref: "silence@1",
  needs: ["probe", "normalise"],
  settings: () => ({ ...DEFAULT_SILENCE_SETTINGS }),
  async run(ctx) {
    const probe = ctx.input<ProbeResult>("probe").result;
    if (probe.audio.length === 0) return analyseEnvelope([]);
    const envelope = await envelopeOf(normalisedMedia(ctx), ctx.signal);
    ctx.onProgress?.(1);
    return analyseEnvelope(envelope);
  },
};
