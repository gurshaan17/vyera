/**
 * compose: project + analysis + resolved theme → scene (spec §6.8). Pure and synchronous;
 * `composeProject` does the loading.
 *
 * Nothing here throws for a decision that cannot be honoured (an emphasis on a word that was
 * cut, a sound cue the theme lacks): it is left out and reported in `scene.issues`, so an
 * agent can see and fix it while the rest of the edit still renders.
 */
import path from "node:path";
import type { JsonValue, Layer, Project, Word } from "@vyera/schema";
import type { ResolvedTheme } from "../skills/themes.js";
import { CutMap, normaliseKeeps, retimeWords } from "../timeline/index.js";
import { SCENE_VERSION, type Scene, type SceneIssue, type SceneLayer } from "./scene.js";
import { applyWordFixes, buildCaptions, type SceneWord } from "./words.js";

export class ComposeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComposeError";
  }
}

export interface ComposeInput {
  project: Project;
  theme: ResolvedTheme;
  /** The media the subject and voice come from (the normalised mezzanine, or the source). */
  media: string;
  /** Frames in that media. */
  sourceFrames: number;
  /** Display size of its frames, `[width, height]`, rotation applied. */
  sourceSize: [number, number];
  /** The `matte` analysis video for that media, if it has been run. */
  matte?: string | null;
  /** The `words` analysis, or null if the project has none. */
  words?: readonly Word[] | null;
  /** Project folder, for resolving relative layer sources. */
  projectDir?: string;
}

/** "…; it has: a, b" when there is something to list. */
const hasList = (known: string[]) => (known.length ? `; it has: ${known.join(", ")}` : "");

/** Default camera move lengths, in frames at 30 fps (theme motion uses the same unit). */
const CAMERA_DEFAULT_30: Record<string, number> = { shake: 9 };
const CAMERA_FALLBACK_30 = 15;

/** Frames at the 30 fps reference → frames at the project rate. */
const at30 = (frames30: number, fps: [number, number]) =>
  Math.max(1, Math.round((frames30 * fps[0]) / (fps[1] * 30)));

function layerProps(layer: Layer, projectDir: string | undefined): SceneLayer["props"] {
  const src = (s: string) =>
    s.startsWith("asset:") || !projectDir ? s : path.resolve(projectDir, s);
  switch (layer.type) {
    case "text":
      return { text: layer.text, ...(layer.style ? { style: layer.style } : {}) };
    case "captions":
      return { style: layer.style };
    case "image":
      return { src: src(layer.src), fit: layer.fit };
    case "video":
      return { src: src(layer.src), fit: layer.fit, clipFrom: layer.clipFrom, muted: layer.muted };
    case "shape":
      return { shape: layer.shape, ...(layer.props as { [k: string]: JsonValue }) };
    case "template":
      return layer.props as { [k: string]: JsonValue };
  }
}

export function compose(input: ComposeInput): Scene {
  const { project, theme } = input;
  const fps = project.timebase.fps;
  const d = project.decisions;
  const issues: SceneIssue[] = [];
  const issue = (where: string, message: string) => issues.push({ where, message });

  // Cuts. No cuts means the whole clip.
  const requested = d.cuts.length ? normaliseKeeps(d.cuts) : [{ from: 0, to: input.sourceFrames }];
  const keeps = requested
    .map((k) => ({ from: k.from, to: Math.min(k.to, input.sourceFrames) }))
    .filter((k) => k.to > k.from);
  if (d.cuts.some((k) => k.to > input.sourceFrames)) {
    issue(
      "/decisions/cuts",
      `keep ranges past the end of the clip (${input.sourceFrames} frames) were trimmed`,
    );
  }
  const map = new CutMap(keeps);
  const frames = map.duration;
  if (frames === 0) throw new ComposeError("the cuts keep nothing, so there is nothing to render");

  // Words, emphasis and fixes.
  const source = input.words ?? null;
  const strength = new Map<number, number>();
  d.emphasis.forEach((e, i) => {
    if (!source)
      issue(`/decisions/emphasis/${i}`, "emphasis needs a transcript; run the words analyser");
    else if (e.word >= source.length) {
      issue(
        `/decisions/emphasis/${i}`,
        `word ${e.word} does not exist (the transcript has ${source.length} words)`,
      );
    } else strength.set(e.word, Math.max(strength.get(e.word) ?? 0, e.strength));
  });
  const timed: SceneWord[] = source
    ? retimeWords(source, map, fps).map((w) => ({ ...w, emphasis: strength.get(w.index) ?? 0 }))
    : [];
  const kept = new Set(timed.map((w) => w.index));
  d.emphasis.forEach((e, i) => {
    if (source && e.word < source.length && !kept.has(e.word)) {
      issue(`/decisions/emphasis/${i}`, `word ${e.word} ("${source[e.word]?.text}") was cut`);
    }
  });
  const words = applyWordFixes(timed, d.wordFixes);

  // Captions.
  let captions: Scene["captions"] = null;
  if (d.captions.enabled) {
    if (!source) issue("/decisions/captions", "captions need a transcript; run the words analyser");
    captions = buildCaptions(words, { maxWordsPerLine: d.captions.maxWordsPerLine, fps });
  }

  // Layers. Captions are on unless turned off, so add a captions layer if the project has none.
  const layers: SceneLayer[] = [];
  const projectLayers: Layer[] = [...project.layers];
  if (d.captions.enabled && !projectLayers.some((l) => l.type === "captions")) {
    projectLayers.push({
      id: "captions",
      type: "captions",
      style: "theme:captions",
      behindSubject: false,
      origin: "skill",
    });
  }
  projectLayers.forEach((layer, i) => {
    const where = `/layers/${i}`;
    if (layer.type === "captions" && !d.captions.enabled) {
      issue(where, "this captions layer shows nothing because captions are turned off");
    }
    const from = layer.from ?? 0;
    const to = Math.min(layer.to ?? frames, frames);
    if (from >= frames) {
      issue(
        where,
        `layer "${layer.id}" starts at frame ${from}, after the edit ends (${frames} frames)`,
      );
      return;
    }
    if (layer.to !== undefined && layer.to > frames) {
      issue(where, `layer "${layer.id}" was shortened to end with the edit`);
    }
    const pass = layer.behindSubject ? "bg" : "fg";
    layers.push({
      id: layer.id,
      template: layer.type === "template" ? layer.component : `vyera/${layer.type}`,
      pass,
      from,
      to,
      z: layers.filter((l) => l.pass === pass).length,
      origin: layer.origin,
      props: layerProps(layer, input.projectDir),
    });
  });

  // Camera.
  const camera: Scene["camera"] = [];
  d.camera.forEach((c, i) => {
    if (c.at >= frames) {
      issue(`/decisions/camera/${i}`, `the ${c.move} at frame ${c.at} is after the edit ends`);
      return;
    }
    const length =
      c.duration ??
      at30(
        theme.theme.motion?.[c.move]?.duration ?? CAMERA_DEFAULT_30[c.move] ?? CAMERA_FALLBACK_30,
        fps,
      );
    camera.push({
      from: c.at,
      to: Math.min(frames, c.at + length),
      move: c.move,
      amount: c.amount,
    });
  });
  camera.sort((a, b) => a.from - b.from);

  // Sound effects.
  const palette = theme.theme.sfx ?? {};
  const sfx: Scene["sfx"] = [];
  d.sfx.forEach((s, i) => {
    const sound = palette[s.cue];
    if (!sound) {
      issue(
        `/decisions/sfx/${i}`,
        `the theme has no "${s.cue}" sound${hasList(Object.keys(palette))}`,
      );
    } else if (s.at >= frames) {
      issue(`/decisions/sfx/${i}`, `the "${s.cue}" sound at frame ${s.at} is after the edit ends`);
    } else {
      sfx.push({
        at: s.at,
        cue: s.cue,
        asset: sound.asset,
        gainDb: (sound.gain ?? 0) + (s.gain ?? 0),
      });
    }
  });
  sfx.sort((a, b) => a.at - b.at || a.cue.localeCompare(b.cue));

  // Music: the first track of the chosen mood (or the theme's first mood).
  let music: Scene["music"] = null;
  if (d.music.enabled) {
    const moods = theme.theme.music ?? {};
    const mood = d.music.mood ?? Object.keys(moods)[0];
    const track = mood ? moods[mood]?.[0] : undefined;
    if (mood && track) {
      music = {
        mood,
        asset: track.asset,
        gainDb: (track.gain ?? 0) + (d.music.gain ?? 0),
        duck: d.music.duck,
      };
    } else if (d.music.mood) {
      issue(
        "/decisions/music/mood",
        `the theme has no "${d.music.mood}" music${hasList(Object.keys(moods))}`,
      );
    }
  }

  return {
    scene: SCENE_VERSION,
    fps,
    size: project.output.size,
    frames,
    source: {
      file: input.media,
      frames: input.sourceFrames,
      size: input.sourceSize,
      matte: input.matte ?? null,
      keeps,
    },
    themeRef: theme.ref,
    theme: theme.theme,
    words,
    captions,
    layers,
    camera,
    sfx,
    music,
    needsMatte: layers.some((l) => l.pass === "bg"),
    output: { platform: project.output.platform, loudness: project.output.loudness },
    issues,
  };
}
