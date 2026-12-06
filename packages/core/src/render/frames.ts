/**
 * Single frames with ffmpeg: reading frame `n` of a clip exactly, and compositing one output
 * frame as `bg · subject · fg` (spec §8). The subject's alpha comes from the matte and never
 * passes through the browser.
 */
import type { Fps } from "@vyera/schema";
import { runTool } from "../runtime/index.js";
import type { SubjectCrop } from "./camera.js";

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
      "-y",
      "-v",
      "error",
      "-ss",
      seekTime(frame, fps),
      "-i",
      media,
      "-frames:v",
      "1",
      "-update",
      "1",
      out,
    ],
    { signal },
  );
}

export interface CompositeOptions {
  /** Output size. */
  size: [number, number];
  fps: Fps;
  /** Opaque graphics behind the subject; omitted when there is no matte (nothing shows). */
  bg?: string | undefined;
  /** Transparent graphics in front of the subject. */
  fg?: string | undefined;
  /** The subject: media, frame in it, and where it sits. */
  subject: { media: string; frame: number; crop: SubjectCrop } | null;
  /** Matte clip, frame-aligned with the subject media; white is the subject. */
  matte?: string | undefined;
  /** Colour treatment of the subject. */
  saturation?: number | undefined;
  /** Colour behind everything when there is neither a subject nor a bg pass. */
  background?: string | undefined;
  out: string;
  signal?: AbortSignal | undefined;
}

/** One finished output frame, written as PNG. */
export async function compositeFrame(o: CompositeOptions): Promise<void> {
  const [w, h] = o.size;
  const inputs: string[] = [];
  const add = (...args: string[]) => {
    inputs.push(...args);
    return inputs.filter((a) => a === "-i").length - 1;
  };
  const filters: string[] = [];
  let base: string;

  // Every input is one frame; resetting timestamps lines them up at zero (after a seek the
  // subject's first frame is a little after it, and overlay would not see it yet).
  const zero = "setpts=PTS-STARTPTS";
  if (o.bg) {
    filters.push(`[${add("-i", o.bg)}:v]${zero}[bgpass]`);
    base = "bgpass";
  } else {
    const colour = (o.background ?? "#000000").replace("#", "0x");
    filters.push(`color=c=${colour}:s=${w}x${h}:d=1,format=rgb24[canvas]`);
    base = "canvas";
  }

  if (o.subject) {
    const { media, frame, crop } = o.subject;
    const place = `scale=${crop.scaledW}:${crop.scaledH}:flags=bicubic,crop=${w}:${h}:${crop.x}:${crop.y},setsar=1`;
    const at = seekTime(frame, o.fps);
    const s = add("-ss", at, "-i", media);
    const sat =
      o.saturation !== undefined && o.saturation !== 1 ? `,eq=saturation=${o.saturation}` : "";
    filters.push(`[${s}:v]${zero},${place}${sat},format=rgba[subj]`);
    let subject = "subj";
    if (o.matte) {
      const m = add("-ss", at, "-i", o.matte);
      filters.push(`[${m}:v]${zero},${place},format=gray[matte]`, "[subj][matte]alphamerge[cut]");
      subject = "cut";
    }
    filters.push(`[${base}][${subject}]overlay=format=auto[withsubj]`);
    base = "withsubj";
  }

  if (o.fg) {
    filters.push(`[${add("-i", o.fg)}:v]${zero}[fgpass]`);
    filters.push(`[${base}][fgpass]overlay=format=auto[withfg]`);
    base = "withfg";
  }
  filters.push(`[${base}]format=rgb24[out]`);

  await runTool(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-update",
      "1",
      o.out,
    ],
    { signal: o.signal },
  );
}
