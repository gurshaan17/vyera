/**
 * Models fetched on demand (spec §6.3, §10): nothing is downloaded until an analyser needs it,
 * every file is checked against a pinned SHA-256, and its licence is recorded next to it.
 *
 *   ~/.vyera/models/ggml-base.en.bin
 *   ~/.vyera/models/ggml-base.en.bin.json   { id, sha256, size, license, url, verifiedAt }
 */
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { sha256File, writeJsonAtomic } from "../project/io.js";
import { DownloadError, downloadVerified, offline } from "./download.js";
import { vyeraHome } from "./index.js";

export interface ModelSpec {
  id: string;
  file: string;
  url: string;
  sha256: string;
  size: number;
  /** SPDX licence identifier of the weights. */
  license: string;
  /** Where the model comes from, for people. */
  homepage: string;
}

export const MODELS = {
  "whisper-base.en": {
    id: "whisper-base.en",
    file: "ggml-base.en.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
    sha256: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
    size: 147_964_211,
    license: "MIT",
    homepage: "https://github.com/ggml-org/whisper.cpp",
  },
  /** Robust Video Matting, MobileNetV3, fp32. GPL-3.0: downloaded on demand, never bundled. */
  "rvm-mobilenetv3": {
    id: "rvm-mobilenetv3",
    file: "rvm_mobilenetv3_fp32.onnx",
    url: "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx",
    sha256: "88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828",
    size: 14_975_696,
    license: "GPL-3.0",
    homepage: "https://github.com/PeterL1n/RobustVideoMatting",
  },
} as const satisfies Record<string, ModelSpec>;

export type ModelId = keyof typeof MODELS;

export class ModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelError";
  }
}

interface ModelRecord {
  id: string;
  sha256: string;
  size: number;
  mtimeMs: number;
  license: string;
  url: string;
  verifiedAt: string;
}

export function modelsDir(): string {
  return path.join(vyeraHome(), "models");
}

export function modelPath(spec: ModelSpec): string {
  return path.join(modelsDir(), spec.file);
}

/** True when the model is on disk and verified, without hashing it again. */
export async function hasModel(spec: ModelSpec): Promise<boolean> {
  const file = modelPath(spec);
  const [info, record] = await Promise.all([
    stat(file).catch(() => null),
    readFile(`${file}.json`, "utf8")
      .then((t) => JSON.parse(t) as ModelRecord)
      .catch(() => null),
  ]);
  return (
    !!info &&
    !!record &&
    record.sha256 === spec.sha256 &&
    record.size === info.size &&
    record.mtimeMs === info.mtimeMs
  );
}

async function record(spec: ModelSpec, url: string): Promise<void> {
  const file = modelPath(spec);
  const info = await stat(file);
  const rec: ModelRecord = {
    id: spec.id,
    sha256: spec.sha256,
    size: info.size,
    mtimeMs: info.mtimeMs,
    license: spec.license,
    url,
    verifiedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(`${file}.json`, rec);
}

export interface EnsureModelOptions {
  signal?: AbortSignal | undefined;
  /** Bytes received so far and the expected total. */
  onProgress?: ((received: number, total: number) => void) | undefined;
  /** Download from here instead of the spec's URL (mirrors, tests). */
  url?: string | undefined;
}

/**
 * Path of a verified copy of the model, downloading it first if needed. A file placed by hand
 * is accepted when its checksum matches. `VYERA_OFFLINE=1` forbids downloading.
 */
export async function ensureModel(spec: ModelSpec, opts: EnsureModelOptions = {}): Promise<string> {
  const file = modelPath(spec);
  if (await hasModel(spec)) return file;
  await mkdir(modelsDir(), { recursive: true });

  if ((await stat(file).catch(() => null))?.isFile()) {
    if ((await sha256File(file)) === spec.sha256) {
      await record(spec, "local");
      return file;
    }
    await rm(file, { force: true });
  }

  if (offline()) {
    throw new ModelError(
      `${spec.id} is not installed and VYERA_OFFLINE=1 forbids downloading it. ` +
        `Download ${spec.url} and place it at ${file}.`,
    );
  }

  const url = opts.url ?? spec.url;
  try {
    await downloadVerified(spec.id, url, file, spec, opts);
  } catch (e) {
    throw e instanceof DownloadError ? new ModelError(e.message) : e;
  }
  await record(spec, url);
  return file;
}
