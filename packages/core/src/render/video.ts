/**
 * The two video render modes (spec §6.2): `proxy`, small and quick for a person to review, and
 * `final`, full size at the platform preset. Both build the composite graph that stills use,
 * fed differently:
 *
 *   - graphics: PNGs from the render pages, piped in timeline order (`image2pipe`);
 *   - subject and matte: the clip itself, with only the kept frames selected and retimed;
 *   - camera: the crop windows set per frame by sendcmd, the same numbers as a still's crop;
 *   - audio: the mix, made first and exactly as long as the edit.
 *
 * So frame `n` of a final render is the still of frame `n`. Pages render in parallel and are
 * written in order, with a bounded queue so memory stays flat on long edits.
 */
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import { probeFile } from "../analysis/probe.js";
import { MIX_RATE, type MixResult, mixAudio } from "../audio/mix.js";
import type { Scene, SceneIssue } from "../compose/scene.js";
import type { Chrome } from "../runtime/chrome.js";
import { filterScriptArgs } from "../runtime/index.js";
import { pipeTo } from "../runtime/pipe.js";
import type { SkillRegistry } from "../skills/registry.js";
import { cameraCommands } from "./camera.js";
import { compositeGraph } from "./frames.js";
import { openSceneRenderer } from "./scene-renderer.js";

export type VideoMode = "proxy" | "final";

/** The longest and shortest side of a proxy. */
const PROXY_LONG = 960;
const PROXY_SHORT = 540;

const even = (n: number) => Math.max(2, 2 * Math.floor(n / 2));

/** Size of a render: the scene's for `final`, fitted inside 540×960 (or 960×540) for `proxy`. */
export function videoSize(mode: VideoMode, size: readonly [number, number]): [number, number] {
  const [w, h] = size;
  if (mode === "final") return [w, h];
  const k = Math.min(1, PROXY_LONG / Math.max(w, h), PROXY_SHORT / Math.min(w, h));
  return [even(w * k), even(h * k)];
}

interface Encoding {
  preset: string;
  crf: number;
  audioBitrate: string;
  workers: number;
}

const ENCODING: Record<VideoMode, Encoding> = {
  proxy: { preset: "veryfast", crf: 26, audioBitrate: "128k", workers: 2 },
  final: { preset: "medium", crf: 18, audioBitrate: "192k", workers: 3 },
};

export interface VideoProgress {
  stage: "audio" | "frames";
  /** Frames written to the encoder. */
  frame: number;
  frames: number;
  /** 0–1 over the whole render. */
  fraction: number;
}

export interface VideoOptions {
  mode: VideoMode;
  registry: SkillRegistry;
  /** Where the MP4 goes; written beside it first and renamed, so it is never half there. */
  out: string;
  /** Folder for intermediate files; removed afterwards by the caller. */
  workDir: string;
  /** Whether the source has audio; probed when not given. */
  hasAudio?: boolean | undefined;
  /** Render pages working in parallel; the mode's default when not given. */
  workers?: number | undefined;
  chrome?: Chrome | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((p: VideoProgress) => void) | undefined;
}

export interface VideoResult {
  file: string;
  mode: VideoMode;
  size: [number, number];
  fps: Fps;
  frames: number;
  loudness: MixResult["loudness"];
  /** Problems found while rendering (the scene's own are the caller's). */
  issues: SceneIssue[];
}

/** `select` that keeps the half-open source ranges, then numbers the kept frames from 0. */
export function keepFilter(keeps: readonly { from: number; to: number }[], fps: Fps): string {
  const terms = keeps.filter((k) => k.to > k.from).map((k) => `between(n,${k.from},${k.to - 1})`);
  return `select='${terms.join("+") || "0"}',setpts=N/(${fps[0]}/${fps[1]})/TB`;
}

/** Render the scene to an MP4. */
export async function renderVideo(scene: Scene, opts: VideoOptions): Promise<VideoResult> {
  const { mode, signal, workDir } = opts;
  const enc = ENCODING[mode];
  const size = videoSize(mode, scene.size);
  const fps = scene.fps;
  const frames = scene.frames;
  if (frames < 1) throw new RangeError("the edit is empty: there are no frames to render");
  await mkdir(workDir, { recursive: true });
  const progress = (stage: VideoProgress["stage"], frame: number, fraction: number) =>
    opts.onProgress?.({ stage, frame, frames, fraction });

  // Audio first: it is quick, and the encode muxes it as it goes.
  progress("audio", 0, 0);
  const hasAudio = opts.hasAudio ?? (await probeFile(scene.source.file, signal)).audio.length > 0;
  const mix = await mixAudio(scene, {
    registry: opts.registry,
    workDir,
    hasAudio,
    signal,
    onProgress: (f) => progress("audio", 0, 0.1 * f),
  });

  // The proxy is the same scene drawn smaller: layers place themselves on a 1080-wide frame
  // and the camera works in output pixels, so both follow the size.
  const sized: Scene = { ...scene, size };
  const renderer = await openSceneRenderer(sized, {
    registry: opts.registry,
    ...(opts.chrome ? { chrome: opts.chrome } : {}),
    ...(signal ? { signal } : {}),
  });
  try {
    await renderer.addWorkers(Math.max(1, Math.min(opts.workers ?? enc.workers, frames)));
    const { fill, matte } = renderer;

    // Inputs: 0 graphics (stdin), then the clip and its matte, then the mix.
    const inputs = [
      ...["-f", "image2pipe", "-framerate", `${fps[0]}/${fps[1]}`, "-c:v", "png", "-i", "-"],
    ];
    let next = 1;
    let subject: Parameters<typeof compositeGraph>[0]["subject"] = null;
    if (fill) {
      inputs.push("-i", scene.source.file);
      const m = matte ? next + 1 : null;
      if (matte) inputs.push("-i", matte);
      subject = { input: next, matte: m, fill };
      next += matte ? 2 : 1;
      await writeFile(
        path.join(workDir, "camera.cmd"),
        cameraCommands(scene.camera, frames, fps, size, ["camera"]),
      );
      if (matte) {
        await writeFile(
          path.join(workDir, "mattecam.cmd"),
          cameraCommands(scene.camera, frames, fps, size, ["mattecam"]),
        );
      }
    }
    const audio = next;
    inputs.push("-i", mix.file);

    const graph = [
      compositeGraph({
        size,
        graphics: 0,
        hasBg: renderer.hasBg,
        subject,
        window: null,
        commands: { camera: "camera.cmd", mattecam: matte ? "mattecam.cmd" : null },
        subjectPrefix: keepFilter(scene.source.keeps, fps),
        saturation: scene.theme.colour?.saturation,
        background: renderer.background,
        fps,
      }),
      "[out]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[video]",
    ].join(";\n");
    const graphFile = path.join(workDir, "video.graph");
    await writeFile(graphFile, graph);

    const tmp = `${opts.out}.${process.pid}.tmp.mp4`;
    await mkdir(path.dirname(opts.out), { recursive: true });
    const encoder = pipeTo(
      "ffmpeg",
      [
        ...["-y", "-v", "error", ...inputs, ...filterScriptArgs(graphFile)],
        ...["-map", "[video]", "-map", `${audio}:a`, "-frames:v", String(frames)],
        ...["-c:v", "libx264", "-preset", enc.preset, "-crf", String(enc.crf)],
        ...["-pix_fmt", "yuv420p", "-r", `${fps[0]}/${fps[1]}`],
        ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
        ...["-c:a", "aac", "-b:a", enc.audioBitrate, "-ar", String(MIX_RATE)],
        ...["-movflags", "+faststart", tmp],
      ],
      { signal, cwd: workDir },
    );

    try {
      await feedFrames(frames, renderer.workers, (f, w) => renderer.graphics(f, w), {
        write: (png) => encoder.write(png),
        written: (n) => progress("frames", n, 0.1 + (0.9 * n) / frames),
      });
      await encoder.end();
      await rename(tmp, opts.out);
    } catch (e) {
      await encoder.end().catch(() => {});
      await rm(tmp, { force: true });
      throw e;
    }
    progress("frames", frames, 1);
    return {
      file: opts.out,
      mode,
      size,
      fps,
      frames,
      loudness: mix.loudness,
      issues: [...mix.issues.map((i) => ({ ...i })), ...renderer.issues],
    };
  } finally {
    await renderer.close();
  }
}

/**
 * Render frames `0..frames-1` on `workers` pages at once and hand them to `write` in order.
 * A page stays at most a few frames ahead of the writer. The first failure, of a page or of
 * the writer, stops everything and is thrown.
 */
export async function feedFrames(
  frames: number,
  workers: number,
  render: (frame: number, worker: number) => Promise<Buffer>,
  sink: { write: (png: Buffer) => Promise<void>; written?: (count: number) => void },
): Promise<void> {
  const ahead = Math.max(2, workers * 2);
  const ready = new Map<number, Buffer>();
  let written = 0;
  let nextFrame = 0;
  let failure: { error: unknown } | null = null;
  // Anyone waiting for a frame to be ready or written.
  let waiters: (() => void)[] = [];
  const wake = () => {
    const w = waiters;
    waiters = [];
    for (const fn of w) fn();
  };
  const wait = () => new Promise<void>((resolve) => waiters.push(resolve));
  const fail = (error: unknown) => {
    failure ??= { error };
    wake();
  };

  const worker = async (w: number) => {
    try {
      while (!failure) {
        const f = nextFrame++;
        if (f >= frames) return;
        while (!failure && f - written >= ahead) await wait();
        if (failure) return;
        ready.set(f, await render(f, w));
        wake();
      }
    } catch (e) {
      fail(e);
    }
  };
  const writer = async () => {
    try {
      while (written < frames) {
        let png = ready.get(written);
        while (!png && !failure) {
          await wait();
          png = ready.get(written);
        }
        if (failure || !png) return;
        ready.delete(written);
        await sink.write(png);
        written++;
        sink.written?.(written);
        wake();
      }
    } catch (e) {
      fail(e);
    }
  };
  await Promise.all([writer(), ...Array.from({ length: workers }, (_, w) => worker(w))]);
  if (failure) throw (failure as { error: unknown }).error;
}
