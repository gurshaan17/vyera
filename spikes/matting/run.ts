/**
 * Matting spike (SPEC §14): ≥ 8 fps at 540×960 on CPU, and clean hair edges on 3 fixtures.
 *
 * Runs each model over each real-footage fixture through onnxruntime-node, measures throughput
 * (decode → preprocess → inference → postprocess), writes the alpha as a lossless gray video,
 * and writes a review sheet (subject over a flat colour, plus the raw alpha) for visual checks.
 *
 * Models:
 *   rvm      Robust Video Matting, MobileNetV3 fp32 (recurrent; GPL-3.0)
 *   modnet   MODNet portrait matting (per frame; Apache-2.0)
 *
 * Usage: node matting/run.ts [--models rvm,modnet] [--ep cpu|coreml] [--threads N]
 *                            [--ratio 0.375] [--fixtures tos-hair-1,tos-hair-2,tos-hair-3]
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import ort from "onnxruntime-node";
import { DOWNLOADS, ensureDir, fixture, fmt, hardware, median, OUT, run } from "../lib/common.ts";

const { values: args } = parseArgs({
  options: {
    models: { type: "string", default: "rvm,modnet" },
    ep: { type: "string", default: "cpu" },
    threads: { type: "string", default: "0" },
    ratio: { type: "string", default: "0.375" },
    fixtures: { type: "string", default: "tos-hair-1,tos-hair-2,tos-hair-3" },
    repeat: { type: "string", default: "1" },
    "review-only": { type: "boolean", default: false },
  },
});
const W = 540;
const H = 960;
const EP = args.ep;
const THREADS = Number(args.threads);
const RATIO = Number(args.ratio);
const REPEAT = Number(args.repeat);
const outDir = ensureDir(path.join(OUT, "matting"));

/** Decode a video to raw RGB frames of the given size. */
async function* frames(file: string, w: number, h: number): AsyncGenerator<Buffer> {
  const child = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      `scale=${w}:${h}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const size = w * h * 3;
  let pending = Buffer.alloc(0);
  for await (const chunk of child.stdout) {
    pending = Buffer.concat([pending, chunk as Buffer]);
    while (pending.length >= size) {
      yield pending.subarray(0, size);
      pending = pending.subarray(size);
    }
  }
}

/** HWC uint8 → CHW float32, with optional normalisation (x - mean) / std. */
function toTensor(rgb: Buffer, w: number, h: number, mean = 0, std = 1): ort.Tensor {
  const plane = w * h;
  const data = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    data[i] = ((rgb[i * 3] as number) / 255 - mean) / std;
    data[plane + i] = ((rgb[i * 3 + 1] as number) / 255 - mean) / std;
    data[2 * plane + i] = ((rgb[i * 3 + 2] as number) / 255 - mean) / std;
  }
  return new ort.Tensor("float32", data, [1, 3, h, w]);
}

function alphaToGray(alpha: Float32Array): Buffer {
  const out = Buffer.alloc(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    out[i] = Math.round(Math.min(1, Math.max(0, alpha[i] as number)) * 255);
  }
  return out;
}

interface Matter {
  name: string;
  /** Input size the model runs at. */
  inW: number;
  inH: number;
  reset(): void;
  infer(rgb: Buffer): Promise<{ alpha: Float32Array; w: number; h: number }>;
}

function sessionOptions(): ort.InferenceSession.SessionOptions {
  return {
    executionProviders: [EP as "cpu"],
    graphOptimizationLevel: "all",
    ...(THREADS > 0 ? { intraOpNumThreads: THREADS } : {}),
  };
}

async function rvm(): Promise<Matter> {
  const session = await ort.InferenceSession.create(
    path.join(DOWNLOADS, "rvm_mobilenetv3_fp32.onnx"),
    sessionOptions(),
  );
  const zero = () => new ort.Tensor("float32", new Float32Array(1), [1, 1, 1, 1]);
  let rec = [zero(), zero(), zero(), zero()];
  const ratio = new ort.Tensor("float32", new Float32Array([RATIO]), [1]);
  return {
    name: `rvm@${RATIO}`,
    inW: W,
    inH: H,
    reset() {
      rec = [zero(), zero(), zero(), zero()];
    },
    async infer(rgb) {
      const out = await session.run({
        src: toTensor(rgb, W, H),
        r1i: rec[0] as ort.Tensor,
        r2i: rec[1] as ort.Tensor,
        r3i: rec[2] as ort.Tensor,
        r4i: rec[3] as ort.Tensor,
        downsample_ratio: ratio,
      });
      rec = [out.r1o, out.r2o, out.r3o, out.r4o] as typeof rec;
      return { alpha: out.pha?.data as Float32Array, w: W, h: H };
    },
  };
}

async function modnet(): Promise<Matter> {
  const session = await ort.InferenceSession.create(
    path.join(DOWNLOADS, "modnet.onnx"),
    sessionOptions(),
  );
  // MODNet wants sides divisible by 32 and a short edge near 512.
  const inW = 512;
  const inH = 896;
  return {
    name: "modnet",
    inW,
    inH,
    reset() {},
    async infer(rgb) {
      const out = await session.run({ input: toTensor(rgb, inW, inH, 0.5, 0.5) });
      const t = out.output as ort.Tensor;
      return { alpha: t.data as Float32Array, w: inW, h: inH };
    },
  };
}

interface Result {
  model: string;
  fixture: string;
  frames: number;
  fps: number;
  inferMsMedian: number;
}

async function matteFixture(m: Matter, name: string): Promise<Result> {
  const file = fixture(`${name}.mp4`);
  const alphaFile = path.join(outDir, `${name}.${m.name}.alpha.mkv`);
  const enc = spawn(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-s",
      `${m.inW}x${m.inH}`,
      "-r",
      "24",
      "-i",
      "-",
      "-vf",
      `scale=${W}:${H}:flags=bicubic`,
      "-c:v",
      "ffv1",
      alphaFile,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const encDone = new Promise((r) => enc.on("close", r));

  const inferMs: number[] = [];
  let n = 0;
  let timedStart = 0;
  m.reset();
  for (let rep = 0; rep < REPEAT; rep++) {
    for await (const rgb of frames(file, m.inW, m.inH)) {
      if (n === 3) timedStart = performance.now(); // exclude warm-up frames
      const t = performance.now();
      const { alpha } = await m.infer(rgb);
      inferMs.push(performance.now() - t);
      if (rep === 0 && !enc.stdin.write(alphaToGray(alpha))) {
        await new Promise((r) => enc.stdin.once("drain", r));
      }
      n++;
    }
  }
  const elapsed = performance.now() - timedStart;
  enc.stdin.end();
  await encDone;
  return {
    model: m.name,
    fixture: name,
    frames: n,
    fps: (n - 3) / (elapsed / 1000),
    inferMsMedian: median(inferMs.slice(3)),
  };
}

/** Review sheet: three moments per fixture, composited over a flat colour, beside the alpha. */
async function reviewSheet(name: string, models: string[]): Promise<string> {
  const src = fixture(`${name}.mp4`);
  const inputs = ["-i", src];
  for (const m of models) inputs.push("-i", path.join(outDir, `${name}.${m}.alpha.mkv`));
  // Consecutive 1/24 s timestamps, so every filter downstream sees three distinct frames.
  const pick = "select='eq(n\\,4)+eq(n\\,24)+eq(n\\,44)',setpts=N/(24*TB)";
  const parts: string[] = [
    `[0:v]${pick},split=${models.length}${models.map((_, i) => `[s${i}]`).join("")}`,
  ];
  models.forEach((_, i) => {
    parts.push(
      `[${i + 1}:v]${pick},format=gray,split[a${i}][b${i}]`,
      `color=c=0x2e7d32:s=${W}x${H}:r=24[bg${i}]`,
      `[s${i}][a${i}]alphamerge[fg${i}]`,
      `[bg${i}][fg${i}]overlay=shortest=1,scale=270:480,tile=3x1[c${i}]`,
      `[b${i}]scale=270:480,format=rgb24,tile=3x1[t${i}]`,
      `[c${i}][t${i}]hstack[row${i}]`,
    );
  });
  parts.push(`${models.map((_, i) => `[row${i}]`).join("")}vstack=${models.length}[out]`);
  const sheet = path.join(outDir, `${name}.review.png`);
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    ...inputs,
    "-filter_complex",
    models.length > 1 ? parts.join(";") : parts.join(";").replace("vstack=1", "null"),
    "-map",
    "[out]",
    "-frames:v",
    "1",
    sheet,
  ]);
  return sheet;
}

const hw = await hardware();
console.log(JSON.stringify(hw, null, 2));
console.log(
  `ep=${EP} threads=${THREADS || "default"} ratio=${RATIO} ort=${ort.env.versions.common}`,
);

const builders: Record<string, () => Promise<Matter>> = { rvm, modnet };
const names = args.fixtures.split(",");
const results: Result[] = [];
const modelNames: string[] = [];
for (const key of args.models.split(",")) {
  const build = builders[key];
  if (!build) throw new Error(`unknown model ${key}`);
  const m = await build();
  modelNames.push(m.name);
  if (args["review-only"]) continue;
  for (const name of names) {
    const r = await matteFixture(m, name);
    results.push(r);
    console.log(
      `${r.model.padEnd(10)} ${r.fixture.padEnd(11)} ${String(r.frames).padStart(4)} frames  ` +
        `${fmt(r.fps)} fps  (inference median ${fmt(r.inferMsMedian)} ms)`,
    );
  }
}
for (const name of names) console.log(`review: ${await reviewSheet(name, modelNames)}`);

writeFileSync(
  path.join(outDir, `report-${EP}-${THREADS || "default"}.json`),
  `${JSON.stringify({ hardware: hw, ep: EP, threads: THREADS, ratio: RATIO, results }, null, 2)}\n`,
);
