/**
 * The ffmpeg side of rendering (spec §8): reading frame `n` of a clip exactly, and the filter
 * graph that composites `bg · subject · fg`. Stills and video renders build the same graph, so
 * a still is exactly the frame the final render shows; only how frames come in differs.
 *
 * The browser renders both graphics passes into one image, side by side when there is a
 * background pass: `[ bg | fg ]`, each `width × height`. The subject's alpha comes from the
 * matte and never passes through the browser.
 */
import type { Fps } from "@vyera/schema";
import { runTool } from "../runtime/index.js";
import type { BaseFill, CameraWindow } from "./camera.js";

/**
 * Seek target for frame `n`: half a frame early, so ffmpeg's accurate seek (which keeps the
 * first frame at or after the target) lands on `n` whatever the rounding of its timestamp.
 */
export function seekTime(frame: number, fps: Fps): string {
  return Math.max(0, ((frame - 0.5) * fps[1]) / fps[0]).toFixed(6);
}

/** Frame `n` of a constant-rate clip as a PNG file. */
export async function extractFrame(
  media: string,
  frame: number,
  fps: Fps,
  out: string,
  signal?: AbortSignal,
): Promise<void> {
  await runTool(
    "ffmpeg",
    [
      ...["-y", "-v", "error", "-ss", seekTime(frame, fps), "-i", media],
      ...["-frames:v", "1", "-update", "1", out],
    ],
    { signal },
  );
}

export interface GraphOptions {
  size: [number, number];
  /** Input index of the graphics image or stream. */
  graphics: number;
  /** The graphics carry a background pass (left half). */
  hasBg: boolean;
  /** Subject input, and the matte's when there is one; null when there is no picture. */
  subject: { input: number; matte: number | null; fill: BaseFill } | null;
  /** A fixed camera window (stills), or null for one driven by sendcmd (`crop@camera`). */
  window: CameraWindow | null;
  saturation?: number | undefined;
  /** Colour behind everything when there is neither a subject nor a background pass. */
  background: string;
  /** Applied to the subject and matte streams first (e.g. selecting the kept frames). */
  subjectPrefix?: string | undefined;
  /**
   * With a dynamic window: sendcmd files (relative to ffmpeg's working folder) for the subject's
   * crop and the matte's, each read in its own stream so commands land on the right frame.
   */
  commands?: { camera: string; mattecam: string | null } | undefined;
  /** Frame rate of the colour canvas; needed for video (stills take one frame). */
  fps?: Fps | undefined;
}

/**
 * The composite filter graph. Its output is labelled `[out]`, RGB. In the dynamic form the
 * camera crops are named `crop@camera` and `crop@mattecam`, for `cameraCommands`.
 */
export function compositeGraph(o: GraphOptions): string {
  const [w, h] = o.size;
  const f: string[] = [];
  const zero = "setpts=PTS-STARTPTS";
  const g = `[${o.graphics}:v]`;
  // Layers, bottom up: colour canvas · the whole clip (the plate) · background pass · the
  // subject cut out by its matte · front pass. With a matte the background pass sits between
  // the room and the speaker; without one the clip covers the canvas and only the front pass
  // goes over it.
  const rate = o.fps ? `:r=${o.fps[0]}/${o.fps[1]}` : "";
  f.push(`color=c=${o.background.replace("#", "0x")}:s=${w}x${h}${rate},format=rgba[canvas]`);
  let base = "canvas";
  let n = 0;
  const over = (top: string) => {
    const out = `l${n++}`;
    f.push(`[${base}]${zero}[${out}b]`, `[${top}]${zero}[${out}t]`);
    f.push(`[${out}b][${out}t]overlay=format=auto[${out}]`);
    base = out;
  };
  if (o.hasBg) {
    f.push(`${g}split=2[gbg][gfg]`);
    f.push(`[gbg]crop=${w}:${h}:0:0,format=rgba[bgpass]`);
    f.push(`[gfg]crop=${w}:${h}:${w}:0,format=rgba[fgpass]`);
  } else {
    f.push(`${g}format=rgba[fgpass]`);
  }

  if (o.subject) {
    const { scaledW, scaledH } = o.subject.fill;
    const cx = Math.floor((scaledW - w) / 2);
    const cy = Math.floor((scaledH - h) / 2);
    const camera = (name: string) =>
      o.window
        ? `crop=${o.window.w}:${o.window.h}:${o.window.x}:${o.window.y}:exact=1`
        : `crop@${name}=${w}:${h}:0:0:exact=1`;
    const cmdFile = (name: "camera" | "mattecam") => (o.window ? null : o.commands?.[name]);
    const place = (name: "camera" | "mattecam") =>
      [
        // Both streams start at zero before alphamerge pairs them by timestamp: after a seek,
        // a clip and its matte (different containers) can start a millisecond apart, and an
        // unpaired frame passes through with no alpha at all.
        o.subjectPrefix ?? zero,
        ...(cmdFile(name) ? [`sendcmd=f=${cmdFile(name)}`] : []),
        `scale=${scaledW}:${scaledH}:flags=bicubic`,
        `crop=${w}:${h}:${cx}:${cy}`,
        "setsar=1",
        camera(name),
        `scale=${w}:${h}:flags=bicubic`,
      ].join(",");
    const sat =
      o.saturation !== undefined && o.saturation !== 1 ? `,eq=saturation=${o.saturation}` : "";
    f.push(`[${o.subject.input}:v]${place("camera")}${sat},format=rgba[subj]`);
    if (o.subject.matte !== null) {
      f.push("[subj]split=2[plate][subjm]");
      f.push(`[${o.subject.matte}:v]${place("mattecam")},format=gray[matte]`);
      f.push("[subjm][matte]alphamerge[cut]");
      over("plate");
      if (o.hasBg) over("bgpass");
      over("cut");
    } else {
      if (o.hasBg) over("bgpass");
      over("subj");
    }
  } else if (o.hasBg) over("bgpass");
  over("fgpass");
  f.push(`[${base}]format=rgb24[out]`);
  return f.join(";");
}

export interface StillOptions {
  size: [number, number];
  fps: Fps;
  /** The graphics image, `[ bg | fg ]` or just `fg`. */
  graphics: string;
  hasBg: boolean;
  subject: { media: string; frame: number; fill: BaseFill; matte: string | null } | null;
  window: CameraWindow;
  saturation?: number | undefined;
  background: string;
  out: string;
  signal?: AbortSignal | undefined;
}

/** One finished output frame, written as PNG. */
export async function compositeStill(o: StillOptions): Promise<void> {
  const inputs = ["-i", o.graphics];
  let subject: GraphOptions["subject"] = null;
  if (o.subject) {
    const at = seekTime(o.subject.frame, o.fps);
    inputs.push("-ss", at, "-i", o.subject.media);
    if (o.subject.matte) inputs.push("-ss", at, "-i", o.subject.matte);
    subject = { input: 1, matte: o.subject.matte ? 2 : null, fill: o.subject.fill };
  }
  const graph = compositeGraph({
    size: o.size,
    graphics: 0,
    hasBg: o.hasBg,
    subject,
    window: o.window,
    saturation: o.saturation,
    background: o.background,
  });
  await runTool(
    "ffmpeg",
    [
      ...["-y", "-v", "error", ...inputs, "-filter_complex", graph],
      ...["-map", "[out]", "-frames:v", "1", "-update", "1", o.out],
    ],
    { signal: o.signal },
  );
}
