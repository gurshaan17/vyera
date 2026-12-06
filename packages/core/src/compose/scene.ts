/**
 * The scene: everything the renderer and mixer need for one edit, as plain JSON (spec §6.2,
 * §8). It is a pure function of the project, the analysis it references and the resolved
 * theme, so the same inputs always give the same scene, and the same scene the same frames.
 *
 * All times are integer frames on the edited timeline unless named otherwise.
 */
import type { CameraMove, Fps, JsonValue, KeepRange, Origin, Theme } from "@vyera/schema";
import type { CaptionLine, SceneWord } from "./words.js";

export const SCENE_VERSION = 1;

/** Background layers render behind the subject; foreground layers in front (spec §8). */
export type Pass = "bg" | "fg";

export interface SceneLayer {
  id: string;
  /** `vyera/<primitive>` for built-in layers, `skill/component` for skill templates. */
  template: string;
  pass: Pass;
  from: number;
  to: number;
  /** Stacking order within its pass, lowest first. */
  z: number;
  origin: Origin;
  props: { [key: string]: JsonValue };
}

export interface SceneCamera {
  from: number;
  to: number;
  move: CameraMove;
  amount: number;
}

export interface SceneSound {
  at: number;
  cue: string;
  /** `asset:<skill>/<path>`. */
  asset: string;
  gainDb: number;
}

export interface SceneMusic {
  mood: string;
  asset: string;
  gainDb: number;
  duck: boolean;
}

export interface SceneIssue {
  /** Where in the project the problem is, as a JSON Pointer. */
  where: string;
  message: string;
}

export interface Scene {
  scene: typeof SCENE_VERSION;
  fps: Fps;
  /** Output frame size, `[width, height]`. */
  size: [number, number];
  /** Length of the edited timeline. */
  frames: number;
  /** The subject and voice: which source frames play, in order. */
  source: {
    file: string;
    frames: number;
    size: [number, number];
    /** The subject's matte, frame for frame with `file`; null when there is none. */
    matte: string | null;
    keeps: KeepRange[];
  };
  themeRef: string;
  theme: Theme;
  words: SceneWord[];
  /** Null when captions are turned off. */
  captions: CaptionLine[] | null;
  layers: SceneLayer[];
  camera: SceneCamera[];
  sfx: SceneSound[];
  music: SceneMusic | null;
  /** Some layer sits behind the subject, so a matte is needed. */
  needsMatte: boolean;
  output: { platform: string; loudness: number };
  /** Things in the project that could not be honoured; the scene renders without them. */
  issues: SceneIssue[];
}
