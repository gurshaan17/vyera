import { z } from "zod";
import {
  AnalyserName,
  AnalyserRef,
  Id,
  InputKind,
  JsonValue,
  Origin,
  SemVer,
  Sha256,
  SkillRef,
  Slug,
} from "./common.js";
import { Cuts, Frame, Timebase } from "./timebase.js";

/**
 * The project file, `project.json` (spec §6.6). It is the single source of truth for an edit:
 * render is a pure function of this file, the cached analysis it references, and the skill and
 * engine versions.
 *
 * Times: cuts are keep ranges in **source** frames. Every other time (`at`, `from`, `to`) is an
 * integer frame on the **edited** timeline. The engine re-times them when cuts change.
 */

const origin = { origin: Origin.default("skill") };

/** The source clip. Its path is relative to the project folder. */
export const Source = z.object({
  path: z.string().min(1),
  sha256: Sha256,
  kind: InputKind,
});
export type Source = z.infer<typeof Source>;

/** Which analyser output this project was built from, e.g. `{ "words": "words@1" }`. */
export const AnalysisRefs = z.partialRecord(AnalyserName, AnalyserRef);
export type AnalysisRefs = z.infer<typeof AnalysisRefs>;

const evenPixels = z
  .number()
  .int()
  .positive()
  .max(8192)
  .refine((n) => n % 2 === 0, "frame dimensions must be even (H.264 4:2:0)");

export const Output = z.object({
  /** `[width, height]` in pixels. */
  size: z.tuple([evenPixels, evenPixels]),
  /** Export preset, e.g. `generic-vertical`. */
  platform: Slug,
  /** Integrated loudness target in LUFS. */
  loudness: z.number().min(-36).max(-5),
});
export type Output = z.infer<typeof Output>;

export const Emphasis = z.object({
  /** Index of the word in the source transcript. */
  word: z.number().int().nonnegative(),
  /** How hard to hit it: 0 is none, 1 is normal, up to 3. */
  strength: z.number().min(0).max(3).default(1),
  ...origin,
});
export type Emphasis = z.infer<typeof Emphasis>;

export const CameraMove = z.enum([
  "push-in",
  "pull-out",
  "punch-in",
  "shake",
  "pan-left",
  "pan-right",
]);
export type CameraMove = z.infer<typeof CameraMove>;

export const CameraEvent = z.object({
  at: Frame,
  move: CameraMove,
  /** Scale factor for zooms (e.g. 1.08), or strength for shakes and pans. */
  amount: z.number().positive().max(4),
  /** Length in frames; the skill's default when omitted. */
  duration: z.number().int().positive().optional(),
  ...origin,
});
export type CameraEvent = z.infer<typeof CameraEvent>;

export const SfxCue = z.object({
  at: Frame,
  /** A cue from the theme's sound palette, e.g. `impact` or `whoosh`. */
  cue: Slug,
  /** Gain in dB relative to the theme's level. */
  gain: z.number().min(-60).max(12).optional(),
  ...origin,
});
export type SfxCue = z.infer<typeof SfxCue>;

export const Music = z.object({
  enabled: z.boolean().default(true),
  /** A mood from the theme's music palette, e.g. `calm`. */
  mood: Slug.optional(),
  /** Duck the music under speech. */
  duck: z.boolean().default(true),
  /** Gain in dB relative to the theme's level. */
  gain: z.number().min(-60).max(12).optional(),
});
export type Music = z.infer<typeof Music>;

export const CaptionSettings = z.object({
  enabled: z.boolean().default(true),
  maxWordsPerLine: z.number().int().min(1).max(8).default(3),
});
export type CaptionSettings = z.infer<typeof CaptionSettings>;

/**
 * Edit decisions: what happens when. Independent of the look, so changing theme never
 * invalidates them (spec §6.2).
 */
export const Decisions = z.object({
  cuts: Cuts.default([]),
  emphasis: z.array(Emphasis).default([]),
  camera: z.array(CameraEvent).default([]),
  sfx: z.array(SfxCue).default([]),
  music: Music.default({ enabled: true, duck: true }),
  captions: CaptionSettings.default({ enabled: true, maxWordsPerLine: 3 }),
  /** Transcript corrections, misheard text → intended text (`vyera_fix_words`). */
  wordFixes: z.record(z.string().min(1), z.string()).default({}),
});
export type Decisions = z.infer<typeof Decisions>;

/** Look: how it appears. A skill, one of its themes, and dotted-path overrides. */
export const Look = z.object({
  skill: z.object({ name: Slug, version: SemVer }),
  /** `skill/theme`, e.g. `backdrop/ink`. */
  theme: SkillRef,
  /** Theme values to override, by dotted path, e.g. `{ "palette.accent": "#FF7A00" }`. */
  overrides: z
    .record(
      z.string().regex(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/, "expected a dotted path"),
      JsonValue,
    )
    .default({}),
});
export type Look = z.infer<typeof Look>;

const layerBase = {
  id: Id,
  /** First frame on the edited timeline. Omitted means the start. */
  from: Frame.optional(),
  /** Frame after the last one shown. Omitted means the end. */
  to: Frame.optional(),
  /** Render this layer behind the subject (needs the `matte` analysis). */
  behindSubject: z.boolean().default(false),
  ...origin,
};

const Fit = z.enum(["cover", "contain", "fill"]);

export const TextLayer = z.object({
  ...layerBase,
  type: z.literal("text"),
  text: z.string(),
  /** A theme style reference, e.g. `theme:title`. */
  style: z.string().optional(),
});

export const CaptionsLayer = z.object({
  ...layerBase,
  type: z.literal("captions"),
  style: z.string().default("theme:captions"),
});

export const ImageLayer = z.object({
  ...layerBase,
  type: z.literal("image"),
  /** Path relative to the project folder, or `asset:<skill>/<path>`. */
  src: z.string().min(1),
  fit: Fit.default("cover"),
});

export const VideoLayer = z.object({
  ...layerBase,
  type: z.literal("video"),
  src: z.string().min(1),
  fit: Fit.default("cover"),
  /** Frame of the clip to start from. */
  clipFrom: Frame.default(0),
  muted: z.boolean().default(true),
});

export const ShapeLayer = z.object({
  ...layerBase,
  type: z.literal("shape"),
  shape: z.enum(["rect", "ellipse", "line"]),
  props: z.record(z.string(), JsonValue).default({}),
});

/** The extension point: a skill component plus props. */
export const TemplateLayer = z.object({
  ...layerBase,
  type: z.literal("template"),
  /** `skill/component`, e.g. `backdrop/big-word`. */
  component: SkillRef,
  props: z.record(z.string(), JsonValue).default({}),
});

/** Layer primitives are a closed set; `template` is how skills add new visuals (spec §6.6). */
export const Layer = z
  .discriminatedUnion("type", [
    TextLayer,
    CaptionsLayer,
    ImageLayer,
    VideoLayer,
    ShapeLayer,
    TemplateLayer,
  ])
  .refine((l) => l.from === undefined || l.to === undefined || l.to > l.from, {
    message: "a layer must end after it starts",
    path: ["to"],
  });
export type Layer = z.infer<typeof Layer>;

export const Project = z
  .object({
    /** Schema version, `MAJOR.MINOR`. */
    vyera: z.string().regex(/^\d+\.\d+$/),
    timebase: Timebase,
    source: Source,
    analysis: AnalysisRefs.default({}),
    output: Output,
    decisions: Decisions.default({
      cuts: [],
      emphasis: [],
      camera: [],
      sfx: [],
      music: { enabled: true, duck: true },
      captions: { enabled: true, maxWordsPerLine: 3 },
      wordFixes: {},
    }),
    look: Look,
    layers: z.array(Layer).default([]),
  })
  .superRefine((p, ctx) => {
    const seen = new Map<string, number>();
    p.layers.forEach((l, i) => {
      const first = seen.get(l.id);
      if (first !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["layers", i, "id"],
          message: `layer id "${l.id}" is already used by layer ${first}`,
        });
      } else seen.set(l.id, i);
    });
  });
/** A project as stored: defaults applied. */
export type Project = z.infer<typeof Project>;
/** A project as written by hand or by an agent: defaults optional. */
export type ProjectInput = z.input<typeof Project>;
