/**
 * matte: the subject's alpha for every frame (spec §6.2, §8), so layers can sit behind the
 * speaker. Robust Video Matting (MobileNetV3) on CPU through ONNX Runtime, as the M0 spike
 * chose (docs/spikes/matting.md).
 *
 * RVM is GPL-3.0, so it is never bundled: the model is downloaded on first use from its
 * upstream release, checked against a pinned SHA-256 and its licence recorded beside it. The
 * ONNX graph is loaded as data; no RVM code is part of Vyera.
 *
 * Output, in the cache entry:
 *
 *   matte.mkv    lossless grey video (FFV1, every frame a keyframe), white = subject, one frame
 *                per frame of the normalised media at the same rate, so a frame index or seek
 *                time means the same thing in both
 *   result.json  size, frames, model, and how much of the frame the subject covers per second
 *
 * The matte runs at most 540×960 (or 960×540): the spike's speed target, and plenty for an
 * alpha that is scaled up and composited. RVM is recurrent; its state runs through the whole
 * source, which is continuous footage, so cuts in the edit do not smear it.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import { findTool } from "../runtime/index.js";
import { ensureModel, MODELS, type ModelSpec } from "../runtime/models.js";
import { type NormaliseResult, normalisedMedia } from "./normalise.js";
import type { Analyser, AnalysisContext } from "./types.js";

export const MATTE_FILE = "matte.mkv";
export const RVM_MODEL: ModelSpec = MODELS["rvm-mobilenetv3"];

/** Largest matte size, short side × long side. */
export const MATTE_MAX: readonly [number, number] = [540, 960];

export interface MatteResult {
  /** The matte video, relative to the cache entry; null when the clip has no picture. */
  file: string | null;
  size: [number, number];
  frames: number;
  fps: Fps;
  model: { id: string; sha256: string; license: string };
  /** Mean alpha (0–1) for each second of the clip: how much of the frame the subject fills. */
  coverage: number[];
}

export class MatteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MatteError";
  }
}

/** Runs a matting model on one frame at a time, in order. */
export interface Matter {
  id: string;
  sha256: string;
  license: string;
  /** Alpha (0–1, `width × height`) for an RGB frame (`width × height × 3`). */
  infer(rgb: Uint8Array, width: number, height: number): Promise<Float32Array>;
  close(): Promise<void>;
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/** The size a `w × h` clip is matted at: within MATTE_MAX, aspect kept, even sides. */
export function matteSize(w: number, h: number): [number, number] {
  const [short, long] = MATTE_MAX;
  const k = Math.min(1, short / Math.min(w, h), long / Math.max(w, h));
  return [even(w * k), even(h * k)];
}

/**
 * RVM's `downsample_ratio`: its internal pass runs at about 360 px on the long side, the
 * setting the spike measured (0.375 at 960).
 */
export function rvmRatio(w: number, h: number): number {
  return Math.min(1, Math.round((360 / Math.max(w, h)) * 1000) / 1000);
}

/** RVM through ONNX Runtime. The runtime is loaded only when a matte is needed. */
export async function loadRvm(ctx: AnalysisContext): Promise<Matter> {
  // The download is the first 5% of the progress.
  const file = await ensureModel(RVM_MODEL, {
    signal: ctx.signal,
    onProgress: (r, t) => ctx.onProgress?.(0.05 * (r / t)),
  });
  const ort = (await import("onnxruntime-node")).default;
  const session = await ort.InferenceSession.create(file, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
  });
  const zero = () => new ort.Tensor("float32", new Float32Array(1), [1, 1, 1, 1]);
  let state = [zero(), zero(), zero(), zero()];
  let ratio: InstanceType<typeof ort.Tensor> | undefined;
  return {
    id: RVM_MODEL.id,
    sha256: RVM_MODEL.sha256,
    license: RVM_MODEL.license,
    async infer(rgb, w, h) {
      ratio ??= new ort.Tensor("float32", new Float32Array([rvmRatio(w, h)]), [1]);
      const plane = w * h;
      const src = new Float32Array(3 * plane);
      for (let i = 0; i < plane; i++) {
        src[i] = (rgb[i * 3] as number) / 255;
        src[plane + i] = (rgb[i * 3 + 1] as number) / 255;
        src[2 * plane + i] = (rgb[i * 3 + 2] as number) / 255;
      }
      const out = await session.run({
        src: new ort.Tensor("float32", src, [1, 3, h, w]),
        r1i: state[0] as InstanceType<typeof ort.Tensor>,
        r2i: state[1] as InstanceType<typeof ort.Tensor>,
        r3i: state[2] as InstanceType<typeof ort.Tensor>,
        r4i: state[3] as InstanceType<typeof ort.Tensor>,
        downsample_ratio: ratio,
      });
      state = [out.r1o, out.r2o, out.r3o, out.r4o] as typeof state;
      return out.pha?.data as Float32Array;
    },
    close: () => session.release(),
  };
}

/** Decode `file` to raw RGB frames of `w × h`, one buffer per frame (reused: copy to keep). */
async function* decodeFrames(
  file: string,
  w: number,
  h: number,
  signal: AbortSignal | undefined,
): AsyncGenerator<Uint8Array> {
  const child = spawn(
    findTool("ffmpeg").path,
    [
      ...["-v", "error", "-i", file, "-map", "0:v:0"],
      ...["-vf", `scale=${w}:${h}:flags=bicubic,format=rgb24`],
      ...["-f", "rawvideo", "-"],
    ],
    { stdio: ["ignore", "pipe", "pipe"], signal },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d: string) => {
    stderr = (stderr + d).slice(-8000);
  });
  const closed = new Promise<number | null>((resolve) => child.on("close", resolve));
  child.on("error", () => {});
  const size = w * h * 3;
  const frame = new Uint8Array(size);
  let filled = 0;
  let done = false;
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      let at = 0;
      while (at < chunk.length) {
        const n = Math.min(size - filled, chunk.length - at);
        frame.set(chunk.subarray(at, at + n), filled);
        filled += n;
        at += n;
        if (filled === size) {
          yield frame;
          filled = 0;
        }
      }
    }
    done = true;
  } finally {
    // The consumer stopped early (it had every frame it wanted, or failed): stop decoding.
    if (!done) child.kill();
  }
  const code = await closed;
  signal?.throwIfAborted();
  if (code !== 0) throw new MatteError(`decoding ${file} failed: ${stderr.trim()}`);
}

/** An ffmpeg process that encodes raw grey frames into a lossless matte video. */
function matteEncoder(out: string, w: number, h: number, fps: Fps, signal?: AbortSignal) {
  const child = spawn(
    findTool("ffmpeg").path,
    [
      ...["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray"],
      ...["-s", `${w}x${h}`, "-r", `${fps[0]}/${fps[1]}`, "-i", "-"],
      ...["-c:v", "ffv1", "-level", "3", "-g", "1", "-slices", "4", out],
    ],
    { stdio: ["pipe", "ignore", "pipe"], signal },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d: string) => {
    stderr = (stderr + d).slice(-8000);
  });
  child.stdin.on("error", () => {});
  child.on("error", () => {});
  const closed = new Promise<number | null>((resolve) => child.on("close", resolve));
  return {
    async write(frame: Uint8Array) {
      signal?.throwIfAborted();
      if (child.exitCode !== null || child.stdin.destroyed) {
        throw new MatteError(`writing the matte failed: ${stderr.trim() || "the encoder stopped"}`);
      }
      if (!child.stdin.write(frame)) {
        // A pipe to a process that died (cancelled, or failed) never drains: stop waiting when
        // it closes too.
        await new Promise<void>((resolve) => {
          const done = () => {
            child.stdin.off("drain", done);
            child.stdin.off("close", done);
            child.off("close", done);
            resolve();
          };
          child.stdin.once("drain", done);
          child.stdin.once("close", done);
          child.once("close", done);
        });
        signal?.throwIfAborted();
      }
    },
    async end() {
      child.stdin.end();
      const code = await closed;
      signal?.throwIfAborted();
      if (code !== 0) throw new MatteError(`writing the matte failed: ${stderr.trim()}`);
    },
  };
}

export type MatterLoader = (ctx: AnalysisContext) => Promise<Matter>;

/** The analyser, with the model runner injectable (tests use a stand-in). */
export function createMatteAnalyser(
  load: MatterLoader,
  model: Pick<ModelSpec, "id" | "sha256"> = RVM_MODEL,
): Analyser<MatteResult> {
  return {
    name: "matte",
    ref: "matte-rvm@1",
    needs: ["normalise"],
    settings: () => ({ model: model.id, sha256: model.sha256, max: [...MATTE_MAX] }),
    async run(ctx, workDir) {
      const norm = ctx.input<NormaliseResult>("normalise").result;
      const [sw, sh] = norm.size;
      if (norm.frames === 0 || sw === 0 || sh === 0) {
        return {
          file: null,
          size: [0, 0],
          frames: 0,
          fps: norm.fps,
          model: { id: model.id, sha256: model.sha256, license: "" },
          coverage: [],
        };
      }
      const [w, h] = matteSize(sw, sh);
      const matter = await load(ctx);
      const encoder = matteEncoder(path.join(workDir, MATTE_FILE), w, h, norm.fps, ctx.signal);
      const grey = new Uint8Array(w * h);
      const [num, den] = norm.fps;
      const seconds = Math.ceil((norm.frames * den) / num);
      const sums = new Float64Array(seconds);
      const counts = new Uint32Array(seconds);
      let n = 0;
      try {
        for await (const rgb of decodeFrames(normalisedMedia(ctx), w, h, ctx.signal)) {
          ctx.signal?.throwIfAborted();
          if (n >= norm.frames) break;
          const alpha = await matter.infer(rgb, w, h);
          let sum = 0;
          for (let i = 0; i < grey.length; i++) {
            const a = Math.min(1, Math.max(0, alpha[i] as number));
            sum += a;
            grey[i] = Math.round(a * 255);
          }
          const s = Math.floor((n * den) / num);
          sums[s] = (sums[s] ?? 0) + sum / grey.length;
          counts[s] = (counts[s] ?? 0) + 1;
          await encoder.write(grey);
          n++;
          if (n % 10 === 0) ctx.onProgress?.(0.05 + 0.95 * (n / norm.frames));
        }
        if (n === 0) throw new MatteError("the clip decoded to no frames");
        // A decoder that stops a frame or two short (rounding at the very end) must not leave
        // the matte shorter than the video: hold the last frame.
        for (; n < norm.frames; n++) await encoder.write(grey);
        await encoder.end();
      } catch (e) {
        await encoder.end().catch(() => {});
        throw e;
      } finally {
        await matter.close();
      }
      ctx.onProgress?.(1);
      return {
        file: MATTE_FILE,
        size: [w, h],
        frames: norm.frames,
        fps: norm.fps,
        model: { id: matter.id, sha256: matter.sha256, license: matter.license },
        coverage: Array.from(sums, (v, i) =>
          counts[i] ? Math.round((v / (counts[i] ?? 1)) * 1000) / 1000 : 0,
        ),
      };
    },
  };
}

export const matteAnalyser = createMatteAnalyser((ctx) => loadRvm(ctx));
