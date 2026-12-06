/**
 * The default edit (spec §6.7, `vyera_make`): the decisions a skill's recipe makes on a fresh
 * clip, from its analysis alone. Pure functions; an agent can make the same decisions by hand
 * and usually better, this is the good default.
 *
 *   cuts      keep the speech, drop dead air and filler words
 *   emphasis  the words that carry the meaning, spaced out, one early as the hook
 *   camera    a move on some of those words
 */
import type { CameraEvent, Emphasis, Fps, KeepRange, Recipe, Word } from "@vyera/schema";
import type { Span } from "../analysis/silence.js";
import type { SkillRegistry } from "../skills/registry.js";
import { deepMerge } from "../skills/themes.js";
import {
  CutMap,
  frameToMs,
  msToFrame,
  msToFrameCeil,
  normaliseKeeps,
  wordSourceSpan,
} from "../timeline/index.js";

export interface RecipeDefaults {
  cuts: { enabled: boolean; maxPauseMs: number; leadMs: number; tailMs: number; fillers: string[] };
  emphasis: { enabled: boolean; minGapMs: number; hookMs: number };
  camera: { move: CameraEvent["move"]; amount: number; every: number; minGapMs: number } | null;
  layers: { [key: string]: unknown }[];
}

/** What the engine does when no recipe says otherwise: tidy cuts, nothing else. */
export const DEFAULT_RECIPE: RecipeDefaults = {
  cuts: {
    enabled: true,
    maxPauseMs: 400,
    leadMs: 80,
    tailMs: 120,
    fillers: ["um", "uh", "uhm", "umm", "erm", "er", "ah", "hmm", "mm"],
  },
  emphasis: { enabled: false, minGapMs: 2000, hookMs: 2000 },
  camera: null,
  layers: [],
};

/** A skill's recipe merged over the recipes of the skills it extends, over the defaults. */
export function resolveRecipe(skill: string, registry: SkillRegistry): RecipeDefaults {
  const chain: Recipe[] = [];
  const seen = new Set<string>();
  for (let name: string | null = skill; name && !seen.has(name); ) {
    seen.add(name);
    const s = registry.get(name);
    if (s.recipe) chain.unshift(s.recipe);
    name = s.manifest.extends;
  }
  let merged: RecipeDefaults = structuredClone(DEFAULT_RECIPE);
  for (const r of chain) {
    // `camera: null` turns moves off; a camera object replaces the parent's whole.
    const { camera, ...rest } = r;
    merged = deepMerge(merged, rest);
    if (camera !== undefined) {
      merged.camera = camera ? { ...camera, minGapMs: camera.minGapMs ?? 3000 } : null;
    }
  }
  return merged;
}

/** A word without case or surrounding punctuation. */
export const bare = (text: string) =>
  text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Keep ranges (source frames) holding the speech: runs of words with pauses no longer than
 * `maxPauseMs`, each from a little before its first word to a little after its last, and never
 * before the end of the sound that word makes (`speech`, from the silence analysis), so endings
 * are not clipped. Filler words are cut out, splitting the run they sit in. No words: keep all.
 */
export function autoCuts(
  words: readonly Word[],
  speech: readonly Span[] | null,
  sourceFrames: number,
  fps: Fps,
  o: RecipeDefaults["cuts"] = DEFAULT_RECIPE.cuts,
): KeepRange[] {
  if (!o.enabled) return [];
  const fillers = new Set(o.fillers.map(bare));
  const durationMs = frameToMs(sourceFrames, fps);
  const runs: { first: Word; last: Word }[] = [];
  let run: { first: Word; last: Word } | null = null;
  for (const w of words) {
    if (w.end <= w.start) continue;
    if (fillers.has(bare(w.text))) {
      run = null; // a filler ends the run before it
      continue;
    }
    if (run && w.start - run.last.end <= o.maxPauseMs) run.last = w;
    else {
      run = { first: w, last: w };
      runs.push(run);
    }
  }
  if (runs.length === 0) return [];

  const keeps: KeepRange[] = runs.map(({ first, last }, i) => {
    const start = Math.max(0, first.start - o.leadMs);
    let end = last.end + o.tailMs;
    // The sound of the last word can outlast its transcribed end: keep it, within reason.
    const sound = speech?.find((s) => s.start <= last.end && s.end >= last.end);
    if (sound) end = Math.max(end, Math.min(sound.end + 30, last.end + 600));
    const next = runs[i + 1];
    if (next) end = Math.min(end, Math.max(last.end, next.first.start - o.leadMs));
    end = Math.min(end, durationMs);
    return { from: msToFrame(start, fps), to: Math.min(sourceFrames, msToFrameCeil(end, fps)) };
  });
  return normaliseKeeps(keeps.filter((k) => k.to > k.from));
}

/** Words that never carry the point of a sentence. */
const STOPWORDS = new Set(
  (
    "a an the and or but so if then than that this these those there here it its it's is are " +
    "was were be been being am do does did done have has had having i i'm i'll i've i'd me my " +
    "mine we we're our ours you you're your yours he him his she her hers they them their " +
    "theirs what which who whom whose when where why how all any both each few more most other " +
    "some such no nor not only own same too very can will just should now also really actually " +
    "about above after again against at before below between by down during for from in into " +
    "of off on once out over through to under until up with as because while get got go going " +
    "gonna wanna like know think thing things something stuff lot lots kind sort way well yeah " +
    "okay ok right let let's say said make made one two"
  ).split(" "),
);

export interface EmphasisPick extends Emphasis {
  /** Timeline frame the word starts on. */
  at: number;
  text: string;
}

/**
 * Words to emphasise: the content words with the most weight (names, numbers, the word a clause
 * ends on, longer words), each at most once, at least `minGapMs` apart on the edited timeline,
 * preferring one within `hookMs` of the start.
 */
export function pickEmphasis(
  words: readonly Word[],
  keeps: readonly KeepRange[],
  sourceFrames: number,
  fps: Fps,
  o: RecipeDefaults["emphasis"] = DEFAULT_RECIPE.emphasis,
  fillers: readonly string[] = DEFAULT_RECIPE.cuts.fillers,
): EmphasisPick[] {
  if (!o.enabled) return [];
  const map = new CutMap(keeps.length ? keeps : [{ from: 0, to: sourceFrames }]);
  const skip = new Set(fillers.map(bare));
  const candidates: (EmphasisPick & { score: number; ms: number })[] = [];
  words.forEach((w, i) => {
    const text = bare(w.text);
    if (text.length < 3 || STOPWORDS.has(text) || skip.has(text)) return;
    const at = map.sourceToTimeline(wordSourceSpan(w, fps).from);
    if (at === null) return;
    const ms = frameToMs(at, fps);
    const prev = words[i - 1];
    const sentenceStart = !prev || /[.?!]["')\]]*$/.test(prev.text);
    const name = !sentenceStart && /^\p{Lu}/u.test(w.text.replace(/^[^\p{L}\p{N}]+/u, ""));
    const phraseEnd = /[,.?!;:]["')\]]*$/.test(w.text);
    // Longer words weigh more, up to a point: past ~9 letters they get small on screen.
    let score = Math.min(text.length, 7) - (text.length > 9 ? 1 : 0);
    if (name) score += 3;
    if (/\d/.test(text)) score += 2;
    // The point of a clause usually lands on its last word.
    if (phraseEnd) score += 2;
    // Verb forms are weaker than the nouns around them.
    if (/(?:ed|ing)$/.test(text)) score -= 1;
    if ((w.confidence ?? 1) < 0.5) score -= 3;
    if (ms < o.hookMs) score += 3;
    candidates.push({ word: i, strength: 1, origin: "skill", at, text, score, ms });
  });
  candidates.sort((a, b) => b.score - a.score || a.ms - b.ms);
  const picked: typeof candidates = [];
  for (const c of candidates) {
    // Never the same word twice, and never two too close together.
    if (picked.some((p) => p.text === c.text)) continue;
    if (picked.every((p) => Math.abs(p.ms - c.ms) >= o.minGapMs)) picked.push(c);
  }
  return picked
    .sort((a, b) => a.at - b.at)
    .map(({ word, strength, origin, at, text }) => ({ word, strength, origin, at, text }));
}

/** Camera moves on every `every`-th emphasised word, at least `minGapMs` apart. */
export function placeCamera(
  emphasis: readonly Pick<EmphasisPick, "at">[],
  fps: Fps,
  o: RecipeDefaults["camera"],
): CameraEvent[] {
  if (!o) return [];
  const moves: CameraEvent[] = [];
  let last = Number.NEGATIVE_INFINITY;
  emphasis.forEach((e, i) => {
    if (i % o.every !== 0) return;
    const ms = frameToMs(e.at, fps);
    if (ms - last < o.minGapMs) return;
    last = ms;
    moves.push({ at: e.at, move: o.move, amount: o.amount, origin: "skill" });
  });
  return moves;
}
