/**
 * `probe`: what the source is (spec §6.2): duration, frame rate, size, rotation, audio streams
 * and whether the frame rate is variable. It also picks the project timebase.
 */
import type { Fps } from "@vyera/schema";
import { runTool } from "../runtime/index.js";
import type { Analyser } from "./types.js";

export interface ProbeVideo {
  index: number;
  codec: string;
  /** Coded size, before rotation. */
  width: number;
  height: number;
  /** Clockwise rotation a player applies: 0, 90, 180 or 270. */
  rotation: 0 | 90 | 180 | 270;
  /** Size as shown, rotation applied. */
  displaySize: [number, number];
  pixFmt: string | null;
  /** ffprobe's base rate (r_frame_rate). */
  nominalFps: Fps;
  /** Frames over duration (avg_frame_rate). */
  averageFps: Fps;
  /** Frame timing is not constant; normalise is needed. */
  vfr: boolean;
  /** Presentation start of the stream. */
  startMs: number;
}

export interface ProbeAudio {
  index: number;
  codec: string;
  sampleRate: number;
  channels: number;
  startMs: number;
}

export interface ProbeResult {
  container: string;
  durationMs: number;
  video: ProbeVideo | null;
  audio: ProbeAudio[];
  /** The timebase a project on this clip should use. */
  fps: Fps;
}

export class ProbeError extends Error {
  constructor(file: string, detail: string) {
    super(`cannot read ${file}: ${detail}`);
    this.name = "ProbeError";
  }
}

/** Common frame rates a project timebase snaps to. */
export const STANDARD_FPS: readonly Fps[] = [
  [24000, 1001],
  [24, 1],
  [25, 1],
  [30000, 1001],
  [30, 1],
  [48, 1],
  [50, 1],
  [60000, 1001],
  [60, 1],
];

const DEFAULT_FPS: Fps = [30, 1];
const rate = (f: Fps) => f[0] / f[1];

function parseRational(s: string | undefined): Fps | null {
  const m = /^(\d+)\/(\d+)$/.exec(s ?? "");
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  return num > 0 && den > 0 ? [num, den] : null;
}

function nearestStandard(r: number, tolerance: number): Fps | undefined {
  let best: Fps | undefined;
  for (const f of STANDARD_FPS) {
    const err = Math.abs(rate(f) - r) / r;
    if (err <= tolerance && (!best || err < Math.abs(rate(best) - r) / r)) best = f;
  }
  return best;
}

/**
 * Pick the project timebase. A standard rate close to the average wins. For VFR sources the
 * average is low (frames were dropped), so the nominal rate is tried first when it is
 * itself a standard rate; phones often report a nominal rate like 90000/1, which is ignored.
 */
export function chooseFps(nominal: Fps | null, average: Fps | null, vfr: boolean): Fps {
  if (vfr && nominal) {
    const n = nearestStandard(rate(nominal), 0.001);
    if (n && (!average || rate(n) >= rate(average) * 0.99)) return n;
  }
  const basis = average ?? nominal;
  if (!basis) return DEFAULT_FPS;
  const near = nearestStandard(rate(basis), 0.02);
  if (near) return near;
  return [Math.min(120, Math.max(1, Math.round(rate(basis)))), 1];
}

function normaliseRotation(stream: FfStream): 0 | 90 | 180 | 270 {
  const matrix = stream.side_data_list?.find((d) => typeof d.rotation === "number");
  // Display matrix rotation is counter-clockwise; the old `rotate` tag is clockwise.
  const ccw = matrix ? Number(matrix.rotation) : -Number(stream.tags?.rotate ?? 0);
  const cw = (((Math.round(-ccw / 90) * 90) % 360) + 360) % 360;
  return cw as 0 | 90 | 180 | 270;
}

interface FfStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  start_time?: string;
  sample_rate?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: { side_data_type?: string; rotation?: number }[];
}

interface FfProbe {
  streams?: FfStream[];
  format?: { format_name?: string; duration?: string; start_time?: string };
}

const ms = (seconds: string | undefined) => {
  const n = Number(seconds);
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
};

/** Turn ffprobe's JSON into a ProbeResult. */
export function interpretProbe(file: string, info: FfProbe): ProbeResult {
  const streams = info.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams
    .filter((s) => s.codec_type === "audio")
    .map<ProbeAudio>((s) => ({
      index: s.index,
      codec: s.codec_name ?? "unknown",
      sampleRate: Number(s.sample_rate ?? 0),
      channels: s.channels ?? 0,
      startMs: ms(s.start_time),
    }));
  if (!v && audio.length === 0) throw new ProbeError(file, "it has no video or audio streams");

  let video: ProbeVideo | null = null;
  if (v) {
    if (!v.width || !v.height) throw new ProbeError(file, "the video stream has no size");
    const nominal = parseRational(v.r_frame_rate);
    const average = parseRational(v.avg_frame_rate);
    const vfr =
      !!nominal && !!average && Math.abs(rate(nominal) - rate(average)) / rate(nominal) > 0.01;
    const rotation = normaliseRotation(v);
    const turned = rotation === 90 || rotation === 270;
    video = {
      index: v.index,
      codec: v.codec_name ?? "unknown",
      width: v.width,
      height: v.height,
      rotation,
      displaySize: turned ? [v.height, v.width] : [v.width, v.height],
      pixFmt: v.pix_fmt ?? null,
      nominalFps: nominal ?? average ?? DEFAULT_FPS,
      averageFps: average ?? nominal ?? DEFAULT_FPS,
      vfr,
      startMs: ms(v.start_time),
    };
  }
  return {
    container: info.format?.format_name ?? "unknown",
    durationMs: ms(info.format?.duration),
    video,
    audio,
    fps: video ? chooseFps(video.nominalFps, video.averageFps, video.vfr) : DEFAULT_FPS,
  };
}

/** Probe a file directly, without the cache. */
export async function probeFile(file: string, signal?: AbortSignal): Promise<ProbeResult> {
  let stdout: Buffer;
  try {
    ({ stdout } = await runTool(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file],
      { signal },
    ));
  } catch (e) {
    if ((e as Error).name === "ToolNotFoundError") throw e;
    throw new ProbeError(
      file,
      (e as Error).message.split("\n").slice(1).join(" ").trim() || "ffprobe failed",
    );
  }
  return interpretProbe(file, JSON.parse(stdout.toString()) as FfProbe);
}

export const probeAnalyser: Analyser<ProbeResult> = {
  name: "probe",
  ref: "probe@1",
  needs: [],
  run: (ctx) => probeFile(ctx.source, ctx.signal),
};
