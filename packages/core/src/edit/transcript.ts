/**
 * The transcript as an agent reads it (spec §6.7, `vyera_transcript`): token-light, one phrase
 * per line, every word with the index decisions refer to.
 *
 *   fps 30/1 · source 750 frames (25.0s) · edit 648 frames (21.6s)
 *   *n* emphasised, ~n~ cut; [edit time · source frames]
 *   [0.0s · f0–f80] 0:On 1:Tuesday 2:night 3:in *4:Chicago,*
 *   [cut · f1270–f1310] ~37:um~
 *
 * Source frames are what keep ranges (`decisions.cuts`) are written in.
 */
import type { Fps, Word } from "@vyera/schema";
import type { Scene } from "../compose/scene.js";
import { frameToSeconds, wordSourceSpan } from "../timeline/index.js";

export interface TranscriptOptions {
  /** Only words from this edit time on, in seconds. */
  from?: number | undefined;
  /** Only words before this edit time, in seconds. */
  to?: number | undefined;
}

const s1 = (seconds: number) => `${seconds.toFixed(1)}s`;

export function formatTranscript(
  scene: Scene,
  source: readonly Word[] | null,
  opts: TranscriptOptions = {},
): string {
  const fps: Fps = scene.fps;
  const head = [
    `fps ${fps[0]}/${fps[1]} · source ${scene.source.frames} frames (${s1(frameToSeconds(scene.source.frames, fps))}) · edit ${scene.frames} frames (${s1(frameToSeconds(scene.frames, fps))})`,
  ];
  if (!source || source.length === 0) {
    return [...head, "no transcript: analyse `words` first"].join("\n");
  }
  head.push("*n* emphasised, ~n~ cut; [edit time · source frames]");
  // Where each kept word sits on the edit, and its emphasis.
  const kept = new Map(scene.words.map((w) => [w.index, w]));
  const inRange = (t: number | null) =>
    t === null
      ? opts.from === undefined && opts.to === undefined
      : (opts.from === undefined || t >= opts.from) && (opts.to === undefined || t < opts.to);

  const lines: string[] = [];
  let line: { cut: boolean; at: number | null; from: number; to: number; words: string[] } | null =
    null;
  const flush = () => {
    if (!line) return;
    const when = line.cut ? "cut" : s1(line.at ?? 0);
    lines.push(`[${when} · f${line.from}–f${line.to}] ${line.words.join(" ")}`);
    line = null;
  };
  source.forEach((w, i) => {
    const k = kept.get(i);
    const at = k ? frameToSeconds(k.from, fps) : null;
    if (!inRange(at)) return;
    const cut = !k;
    const span = wordSourceSpan(w, fps);
    if (line && line.cut !== cut) flush();
    if (!line) line = { cut, at, from: span.from, to: span.to, words: [] };
    line.to = span.to;
    const text = `${i}:${k ? k.text : w.text}`;
    line.words.push(cut ? `~${text}~` : (k?.emphasis ?? 0) > 0 ? `*${text}*` : text);
    // A phrase ends at punctuation, or after eight words.
    if (/[.?!,;:]["')\]]*$/.test(w.text) || line.words.length >= 8) flush();
  });
  flush();
  return [...head, ...lines].join("\n");
}
