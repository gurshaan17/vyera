/**
 * The audio of an edit (spec §6.1, §8): the voice cut to the kept frames, sound effects on
 * their frames, music ducked under the voice, then loudness-normalised to the platform target.
 * Mixed on its own and muxed by the video encode, as the A/V sync spike settled
 * (docs/spikes/av-sync.md):
 *
 *   - audio is read aligned to video time 0 (`aresample=async=1:first_pts=0`);
 *   - a frame boundary is sample `floor(frame · 48000 · den / num)`;
 *   - the mix is exactly as long as the video, to the sample.
 *
 * Each cut gets a 4 ms fade on both sides so joins never click; fades do not move anything.
 */
import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import type { Scene } from "../compose/scene.js";
import { filterScriptArgs, runTool } from "../runtime/index.js";
import type { SkillRegistry } from "../skills/registry.js";
import { resolveAsset } from "../skills/themes.js";

export const MIX_RATE = 48_000;
const CHANNELS = 2;
const FADE = Math.round(MIX_RATE * 0.004);
/** True peak ceiling for the loudness target, in dBTP. */
export const TRUE_PEAK = -1.5;

/** The first sample of `frame`. */
export function sampleAt(frame: number, fps: Fps): number {
  return Math.floor((frame * MIX_RATE * fps[1]) / fps[0]);
}

export class MixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MixError";
  }
}

export interface MixOptions {
  registry: SkillRegistry;
  /** Folder for the mix and its intermediate files. */
  workDir: string;
  /** The source has an audio stream to cut the voice from. */
  hasAudio: boolean;
  signal?: AbortSignal | undefined;
  onProgress?: ((fraction: number) => void) | undefined;
}

export interface MixResult {
  /** 48 kHz stereo WAV, exactly as long as the edit. */
  file: string;
  samples: number;
  /** Integrated loudness before and after normalising, LUFS; null for silence. */
  loudness: { measured: number | null; target: number };
  issues: { where: string; message: string }[];
}

/**
 * The voice: the source's audio with only the kept frames, as raw stereo float32. Streams, so
 * memory stays flat on long clips.
 */
export async function cutVoice(scene: Scene, out: string, signal?: AbortSignal): Promise<number> {
  const ranges = scene.source.keeps.map((k) => [
    sampleAt(k.from, scene.fps),
    sampleAt(k.to, scene.fps),
  ]);
  const total = ranges.reduce((n, [a = 0, b = 0]) => n + (b - a), 0);
  const sink = createWriteStream(out);
  const sinkDone = new Promise<void>((resolve, reject) => {
    sink.on("finish", resolve);
    sink.on("error", reject);
  });
  const frameBytes = 4 * CHANNELS;
  let carry = Buffer.alloc(0);
  let pos = 0; // source sample of the next frame read
  let written = 0;
  let r = 0; // current range
  const emit = (frames: Float32Array) => {
    const count = frames.length / CHANNELS;
    for (let i = 0; i < count && r < ranges.length; ) {
      const [from = 0, to = 0] = ranges[r] as number[];
      const s = pos + i;
      if (s >= to) {
        r++;
        continue;
      }
      if (s < from) {
        i += Math.min(count - i, from - s);
        continue;
      }
      const n = Math.min(count - i, to - s);
      const chunk = new Float32Array(frames.subarray(i * CHANNELS, (i + n) * CHANNELS));
      // Fade in after a join and out before one.
      for (let j = 0; j < n; j++) {
        const at = s + j;
        const g = Math.min(1, (at - from + 1) / FADE, (to - at) / FADE);
        if (g < 1)
          for (let c = 0; c < CHANNELS; c++)
            chunk[j * CHANNELS + c] = (chunk[j * CHANNELS + c] as number) * g;
      }
      sink.write(Buffer.from(chunk.buffer));
      written += n;
      i += n;
    }
    pos += count;
  };
  await runTool(
    "ffmpeg",
    [
      ...["-v", "error", "-i", scene.source.file, "-map", "0:a:0"],
      ...["-af", `aresample=${MIX_RATE}:async=1:first_pts=0`],
      ...["-ac", String(CHANNELS), "-f", "f32le", "-"],
    ],
    {
      signal,
      onStdout: (data) => {
        const buf = carry.length ? Buffer.concat([carry, data]) : data;
        const whole = buf.length - (buf.length % frameBytes);
        const floats = new Float32Array(new Uint8Array(buf.subarray(0, whole)).buffer);
        carry = Buffer.from(buf.subarray(whole));
        if (floats.length) emit(floats);
      },
    },
  );
  sink.end();
  await sinkDone;
  // A source a little shorter than its video leaves the voice short; the mix pads it.
  return Math.min(written, total);
}

interface Loudnorm {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/** The last JSON object ffmpeg printed (loudnorm's measurement). */
function lastJson(stderr: string): Loudnorm {
  const start = stderr.lastIndexOf("{");
  const end = stderr.lastIndexOf("}");
  if (start < 0 || end < start) throw new MixError("loudness measurement printed nothing");
  return JSON.parse(stderr.slice(start, end + 1)) as Loudnorm;
}

/** Mix the scene's audio to a WAV in `workDir`. */
export async function mixAudio(scene: Scene, opts: MixOptions): Promise<MixResult> {
  const { workDir, signal } = opts;
  const total = sampleAt(scene.frames, scene.fps);
  const issues: MixResult["issues"] = [];
  const inputs: string[] = [];
  let index = 0;
  const input = (...args: string[]) => {
    inputs.push(...args);
    return index++;
  };

  // Voice.
  let voice: number;
  if (opts.hasAudio) {
    const raw = path.join(workDir, "voice.f32");
    await cutVoice(scene, raw, signal);
    voice = input("-f", "f32le", "-ar", String(MIX_RATE), "-ac", String(CHANNELS), "-i", raw);
  } else {
    voice = input("-f", "lavfi", "-i", `anullsrc=r=${MIX_RATE}:cl=stereo`);
  }
  opts.onProgress?.(0.4);

  const fmt = `aresample=${MIX_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const graph: string[] = [`[${voice}:a]${fmt},apad,atrim=end_sample=${total}[voice]`];
  const mix: string[] = [];

  // Sound effects, each delayed to its frame.
  for (const [i, s] of scene.sfx.entries()) {
    let file: string;
    try {
      file = await resolveAsset(s.asset, opts.registry);
    } catch (e) {
      issues.push({
        where: `/decisions/sfx`,
        message: `the "${s.cue}" sound: ${(e as Error).message}`,
      });
      continue;
    }
    const n = input("-i", file);
    const at = sampleAt(s.at, scene.fps);
    graph.push(`[${n}:a]${fmt},volume=${s.gainDb}dB,adelay=${at}S:all=1[sfx${i}]`);
    mix.push(`[sfx${i}]`);
  }

  // Music, looped to length, faded out over the last second, ducked under the voice.
  let duck = false;
  if (scene.music) {
    try {
      const file = await resolveAsset(scene.music.asset, opts.registry);
      const n = input("-stream_loop", "-1", "-i", file);
      const fade = Math.min(total, MIX_RATE);
      graph.push(
        `[${n}:a]${fmt},volume=${scene.music.gainDb}dB,atrim=end_sample=${total},` +
          `afade=t=out:start_sample=${total - fade}:nb_samples=${fade}[music0]`,
      );
      duck = scene.music.duck && opts.hasAudio;
      if (duck) {
        graph.push("[voice]asplit=2[voicemix][key]");
        graph.push(
          "[music0][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400:makeup=1[music]",
        );
      } else graph.push("[music0]anull[music]");
      mix.push("[music]");
    } catch (e) {
      issues.push({ where: "/decisions/music", message: `the music: ${(e as Error).message}` });
    }
  }
  const voiceLabel = duck ? "[voicemix]" : "[voice]";
  graph.push(
    mix.length
      ? `${voiceLabel}${mix.join("")}amix=inputs=${mix.length + 1}:normalize=0:duration=first[mixed]`
      : `${voiceLabel}anull[mixed]`,
  );

  const script = path.join(workDir, "mix.graph");
  const ff = (graphText: string, out: string[]) =>
    writeFile(script, graphText).then(() =>
      runTool(
        "ffmpeg",
        ["-y", "-v", "info", "-nostats", ...inputs, ...filterScriptArgs(script), ...out],
        {
          signal,
        },
      ),
    );

  // Pass 1: measure.
  const target = scene.output.loudness;
  const measure = await ff(
    `${graph.join(";\n")};\n[mixed]loudnorm=I=${target}:TP=${TRUE_PEAK}:LRA=11:print_format=json[m]`,
    ["-map", "[m]", "-f", "null", "-"],
  );
  const m = lastJson(measure.stderr);
  const measured = Number(m.input_i);
  opts.onProgress?.(0.7);

  // Pass 2: normalise to the measured loudness (unless it is silence), at exactly the length.
  const silent = !Number.isFinite(measured) || measured < -70;
  const norm = silent
    ? "anull"
    : `loudnorm=I=${target}:TP=${TRUE_PEAK}:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:` +
      `measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const file = path.join(workDir, "mix.wav");
  await ff(
    `${graph.join(";\n")};\n[mixed]${norm},${fmt},atrim=end_sample=${total},apad=whole_len=${total}[out]`,
    ["-map", "[out]", "-c:a", "pcm_f32le", file],
  );
  opts.onProgress?.(1);
  return {
    file,
    samples: total,
    loudness: { measured: silent ? null : measured, target },
    issues,
  };
}
