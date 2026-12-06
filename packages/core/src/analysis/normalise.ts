/**
 * `normalise`: a constant-frame-rate, rotation-applied mezzanine of the source, made only when
 * the source needs it (spec §6.2). Everything downstream reads frames by index, so the video
 * must have exactly one frame per timebase tick, and audio sample 0 must be video frame 0.
 *
 * Two rules from the A/V sync spike (docs/spikes/av-sync.md):
 * - CFR conversion uses the `fps` filter, never `-r` / `-fps_mode cfr`, which drift on VFR input.
 * - Audio is aligned with `aresample=async=1:first_pts=0` in the same call that reads the video.
 */
import path from "node:path";
import type { Fps } from "@vyera/schema";
import { runTool } from "../runtime/index.js";
import type { ProbeResult } from "./probe.js";
import type { Analyser, AnalysisContext } from "./types.js";

export const MEZZANINE = "mezzanine.mov";
export const AUDIO_RATE = 48_000;

export interface NormaliseResult {
  /** Why a mezzanine was made; empty when the source is used as is. */
  reasons: string[];
  /** The mezzanine, relative to the cache entry, or null to read the source directly. */
  file: string | null;
  fps: Fps;
  /** Display size of the frames, rotation applied. */
  size: [number, number];
  /** Exact number of video frames. */
  frames: number;
  /** Audio as read downstream, or null for a silent clip. */
  audio: { sampleRate: number; channels: number } | null;
}

const sameRate = (a: Fps, b: Fps) => a[0] * b[1] === b[0] * a[1];
const fpsText = (f: Fps) => (f[1] === 1 ? `${f[0]}` : `${f[0]}/${f[1]}`);

/** Why this source needs a mezzanine at this timebase (empty: it does not). */
export function normaliseReasons(probe: ProbeResult, fps: Fps): string[] {
  const v = probe.video;
  if (!v) return [];
  const reasons: string[] = [];
  if (v.vfr) reasons.push("variable frame rate");
  else if (!sameRate(v.averageFps, fps)) {
    reasons.push(`frame rate ${fpsText(v.averageFps)} differs from the timebase ${fpsText(fps)}`);
  }
  if (v.rotation !== 0) reasons.push(`rotated ${v.rotation}°`);
  const a = probe.audio[0];
  if (a && Math.abs(a.startMs - v.startMs) > 1) {
    reasons.push(`audio starts ${a.startMs - v.startMs} ms from the video`);
  }
  if (v.startMs > 1) reasons.push(`video starts at ${v.startMs} ms`);
  if (v.width % 2 || v.height % 2) reasons.push("odd frame size");
  return reasons;
}

/** Exact video frame count, by demuxing (no decode). */
export async function countFrames(file: string, signal?: AbortSignal): Promise<number> {
  const { stdout } = await runTool(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-count_packets",
      "-show_entries",
      "stream=nb_read_packets",
      "-of",
      "csv=p=0",
      file,
    ],
    { signal },
  );
  const n = Number.parseInt(stdout.toString().trim(), 10);
  if (!Number.isFinite(n)) throw new Error(`could not count the frames of ${file}`);
  return n;
}

async function writeMezzanine(
  ctx: AnalysisContext,
  probe: ProbeResult,
  out: string,
): Promise<void> {
  const [num, den] = ctx.fps;
  const hasAudio = probe.audio.length > 0;
  const total = probe.durationMs * 1000;
  await runTool(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-nostats",
      "-progress",
      "pipe:2",
      "-i",
      ctx.source,
      "-map",
      "0:v:0",
      ...(hasAudio ? ["-map", "0:a:0"] : []),
      // Rotation is applied automatically before the filters; the output has none.
      "-vf",
      `fps=${num}/${den},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      "-fps_mode",
      "passthrough",
      "-c:v",
      "libx264",
      "-crf",
      "12",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      // A keyframe every second keeps seeking cheap for the renderer.
      "-g",
      String(Math.max(1, Math.round(num / den))),
      ...(hasAudio
        ? ["-af", `aresample=${AUDIO_RATE}:async=1:first_pts=0`, "-c:a", "pcm_s16le"]
        : []),
      out,
    ],
    {
      signal: ctx.signal,
      onStderr: (chunk) => {
        if (!ctx.onProgress || total <= 0) return;
        const m = /out_time_us=(\d+)/g.exec(chunk);
        if (m) ctx.onProgress(Math.min(1, Number(m[1]) / total));
      },
    },
  );
}

export const normaliseAnalyser: Analyser<NormaliseResult> = {
  name: "normalise",
  ref: "normalise@1",
  needs: ["probe"],
  settings: (ctx) => ({ fps: ctx.fps }),
  async run(ctx, workDir) {
    const probe = ctx.input<ProbeResult>("probe").result;
    const reasons = normaliseReasons(probe, ctx.fps);
    const a = probe.audio[0];
    if (!probe.video) {
      return {
        reasons: [],
        file: null,
        fps: ctx.fps,
        size: [0, 0],
        frames: 0,
        audio: a ? { sampleRate: a.sampleRate, channels: a.channels } : null,
      };
    }
    if (reasons.length === 0) {
      return {
        reasons,
        file: null,
        fps: ctx.fps,
        size: probe.video.displaySize,
        frames: await countFrames(ctx.source, ctx.signal),
        audio: a ? { sampleRate: a.sampleRate, channels: a.channels } : null,
      };
    }
    const out = path.join(workDir, MEZZANINE);
    await writeMezzanine(ctx, probe, out);
    const [w, h] = probe.video.displaySize;
    ctx.onProgress?.(1);
    return {
      reasons,
      file: MEZZANINE,
      fps: ctx.fps,
      size: [w - (w % 2), h - (h % 2)],
      frames: await countFrames(out, ctx.signal),
      audio: a ? { sampleRate: AUDIO_RATE, channels: a.channels } : null,
    };
  },
};

/**
 * The file downstream analysers should read audio and frames from: the mezzanine when one was
 * made, otherwise the source (which is then already aligned).
 */
export function normalisedMedia(ctx: AnalysisContext): string {
  const n = ctx.input<NormaliseResult>("normalise");
  return n.result.file ? path.join(n.dir, n.result.file) : ctx.source;
}
