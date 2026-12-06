/**
 * Words on the edited timeline: transcript corrections (`wordFixes`, set by
 * `vyera_fix_words`) and the grouping of words into caption lines.
 *
 * Fixes are applied after re-timing, so emphasis (which points at source transcript indices)
 * is already attached to each word and survives a fix that merges or splits words.
 */
import type { Fps } from "@vyera/schema";
import { msToFrame, type TimelineWord } from "../timeline/index.js";

/** A word ready for display. */
export interface SceneWord extends TimelineWord {
  /** Emphasis strength, 0 for none. */
  emphasis: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
const leadingPunct = (s: string) => /^[^\p{L}\p{N}]*/u.exec(s)?.[0] ?? "";
const trailingPunct = (s: string) => /[^\p{L}\p{N}]*$/u.exec(s)?.[0] ?? "";

interface Fix {
  match: string[];
  replacement: string[];
}

function parseFixes(fixes: Record<string, string>): Fix[] {
  return Object.entries(fixes)
    .map(([from, to]) => ({
      match: from.split(/\s+/).map(norm).filter(Boolean),
      replacement: to.split(/\s+/).filter(Boolean),
    }))
    .filter((f) => f.match.length > 0)
    .sort((a, b) => b.match.length - a.match.length); // longest phrase first
}

/** Split `[from, to)` into `n` contiguous integer spans weighted by `weights`. */
function splitSpan(from: number, to: number, weights: number[]): [number, number][] {
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out: [number, number][] = [];
  let acc = 0;
  let start = from;
  weights.forEach((w, i) => {
    acc += w;
    const end = i === weights.length - 1 ? to : from + Math.round(((to - from) * acc) / total);
    out.push([start, Math.max(start, end)]);
    start = Math.max(start, end);
  });
  return out;
}

/**
 * Apply transcript corrections, misheard text → intended text. Keys match whole words,
 * ignoring case and punctuation, and may be phrases. The original punctuation around the
 * match is kept, the replacement's spelling is used as written, and its words share the
 * matched time in proportion to their length. An empty replacement removes the words.
 */
export function applyWordFixes(
  words: readonly SceneWord[],
  fixes: Record<string, string>,
): SceneWord[] {
  const list = parseFixes(fixes);
  if (list.length === 0) return words.map((w) => ({ ...w }));
  const out: SceneWord[] = [];
  let i = 0;
  while (i < words.length) {
    const fix = list.find((f) => f.match.every((t, k) => norm(words[i + k]?.text ?? "") === t));
    if (!fix) {
      out.push({ ...(words[i] as SceneWord) });
      i++;
      continue;
    }
    const matched = words.slice(i, i + fix.match.length);
    const first = matched[0] as SceneWord;
    const last = matched.at(-1) as SceneWord;
    i += fix.match.length;
    if (fix.replacement.length === 0) continue;

    const lead = leadingPunct(first.text);
    const trail = trailingPunct(last.text);
    const spans = splitSpan(
      first.from,
      last.to,
      fix.replacement.map((w) => Math.max(1, norm(w).length)),
    );
    const emphasis = Math.max(...matched.map((w) => w.emphasis));
    fix.replacement.forEach((text, k) => {
      let t = text;
      if (k === 0 && lead && !t.startsWith(lead)) t = lead + t;
      if (k === fix.replacement.length - 1 && trail && !trailingPunct(t)) t += trail;
      const [from, to] = spans[k] as [number, number];
      out.push({
        index: first.index,
        text: t,
        from,
        to,
        clipped: matched.some((w) => w.clipped),
        emphasis,
      });
    });
  }
  return out;
}

export interface CaptionLine {
  from: number;
  to: number;
  words: SceneWord[];
}

export interface CaptionOptions {
  maxWordsPerLine: number;
  fps: Fps;
  /** A pause longer than this starts a new line. */
  maxGapMs?: number;
  /** How long a line stays up after its last word, if nothing follows sooner. */
  holdMs?: number;
}

const BREAK_AFTER = /[.!?;:,…]["')\]]*$/u;

/**
 * Group words into caption lines: at most `maxWordsPerLine` words, breaking after
 * punctuation and at pauses. A line shows from its first word until the next line starts, or
 * `holdMs` after its last word, whichever is sooner.
 */
export function buildCaptions(words: readonly SceneWord[], opts: CaptionOptions): CaptionLine[] {
  const maxGap = msToFrame(opts.maxGapMs ?? 400, opts.fps);
  const hold = msToFrame(opts.holdMs ?? 300, opts.fps);
  const lines: CaptionLine[] = [];
  let current: SceneWord[] = [];
  const flush = () => {
    if (current.length) {
      lines.push({
        from: (current[0] as SceneWord).from,
        to: (current.at(-1) as SceneWord).to,
        words: current,
      });
    }
    current = [];
  };
  for (const w of words) {
    const prev = current.at(-1);
    if (
      prev &&
      (current.length >= opts.maxWordsPerLine ||
        BREAK_AFTER.test(prev.text) ||
        w.from - prev.to > maxGap)
    ) {
      flush();
    }
    current.push(w);
  }
  flush();
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    line.to = Math.max(
      line.to,
      Math.min(line.to + hold, next ? next.from : Number.POSITIVE_INFINITY),
    );
  });
  return lines;
}
