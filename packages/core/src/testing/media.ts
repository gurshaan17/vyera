/**
 * Tiny synthetic clips for tests, made with ffmpeg's lavfi sources. Not part of the build.
 */
import path from "node:path";
import { findTool, runTool } from "../runtime/index.js";

export function hasFfmpeg(): boolean {
  try {
    findTool("ffmpeg");
    findTool("ffprobe");
    return true;
  } catch {
    return false;
  }
}

const ffmpeg = (args: string[]) => runTool("ffmpeg", ["-y", "-v", "error", ...args]);
const h264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];

export interface ClipOptions {
  seconds?: number;
  fps?: string;
  size?: string;
  audio?: boolean;
}

/** A test pattern with a 440 Hz tone. */
export async function makeClip(file: string, opts: ClipOptions = {}): Promise<string> {
  const { seconds = 2, fps = "30", size = "320x240", audio = true } = opts;
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=${size}:rate=${fps}:duration=${seconds}`,
    ...(audio
      ? ["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${seconds}`]
      : []),
    ...h264,
    ...(audio ? ["-c:a", "aac", "-shortest"] : []),
    file,
  ]);
  return file;
}

/**
 * The same clip flagged as needing a clockwise turn of `degrees` to display (a phone held
 * upright records 90), by stream copy.
 */
export async function makeRotated(src: string, file: string, degrees = 90): Promise<string> {
  try {
    // -display_rotation is counter-clockwise.
    await ffmpeg(["-display_rotation", String(-degrees), "-i", src, "-c", "copy", file]);
  } catch {
    // ffmpeg before 6.1 has no -display_rotation; the old rotate tag does the same job.
    await ffmpeg(["-i", src, "-c", "copy", "-metadata:s:v:0", `rotate=${degrees}`, file]);
  }
  return file;
}

/** Every 7th frame dropped with timestamps kept, like a phone recording. */
export async function makeVfr(src: string, file: string): Promise<string> {
  await ffmpeg([
    "-i",
    src,
    "-vf",
    "select='not(eq(mod(n\\,7)\\,5))'",
    "-fps_mode",
    "passthrough",
    ...h264,
    "-c:a",
    "copy",
    file,
  ]);
  return file;
}

/** Audio only (a voice-over with no picture). */
export async function makeAudio(file: string, seconds = 2): Promise<string> {
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=220:sample_rate=44100:duration=${seconds}`,
    file,
  ]);
  return file;
}

export const media = (dir: string, name: string) => path.join(dir, name);

/**
 * Tone bursts with quiet noise between them: "speech" for the first `on` seconds of every
 * second, for `seconds` seconds.
 */
export async function makeBursts(file: string, seconds = 3, on = 0.5): Promise<string> {
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='if(lt(mod(t\\,1)\\,${on})\\,0.5*sin(2*PI*440*t)\\,0.002*(random(0)-0.5))':s=48000:d=${seconds}`,
    file,
  ]);
  return file;
}

/** A clip of a lavfi video source (e.g. `color=c=0x808080:s=320x240`), no audio. */
export async function makeLavfi(
  file: string,
  source: string,
  opts: { seconds?: number; fps?: string } = {},
): Promise<string> {
  const { seconds = 1, fps = "30" } = opts;
  // Rate and duration belong to the source, the first filter of the chain.
  const [head, ...rest] = source.split(",");
  const input = [`${head}:r=${fps}:d=${seconds}`, ...rest].join(",");
  await ffmpeg(["-f", "lavfi", "-i", input, ...h264, file]);
  return file;
}

/** The RGB colour of one pixel of an image (or a video's first frame). */
export async function pixelAt(
  file: string,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  const { stdout } = await runTool("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `crop=1:1:${x}:${y}`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  ]);
  return [stdout[0] ?? 0, stdout[1] ?? 0, stdout[2] ?? 0];
}

/** Width and height of an image or video. */
export async function imageSize(file: string): Promise<[number, number]> {
  const { stdout } = await runTool("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    file,
  ]);
  const [w, h] = stdout.toString().trim().split(",").map(Number);
  return [w ?? 0, h ?? 0];
}

/** Raw RGB bytes of an image, for exact comparisons. */
export async function rawPixels(file: string): Promise<Buffer> {
  const { stdout } = await runTool("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  ]);
  return stdout;
}

/** A still image of a lavfi video source, e.g. `color=c=0x0000ff:s=160x120`. */
export async function makeImage(file: string, source: string): Promise<string> {
  await ffmpeg(["-f", "lavfi", "-i", source, "-frames:v", "1", "-update", "1", file]);
  return file;
}
