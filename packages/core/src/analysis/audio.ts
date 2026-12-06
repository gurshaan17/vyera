/** Decoding audio for analysers. */
import { runTool } from "../runtime/index.js";

/**
 * Decode the first audio stream to mono float32 PCM at `rate`, aligned so sample 0 is video
 * time 0, streaming it to `onSamples` in order. Memory stays flat on long clips.
 */
export async function streamPcm(
  file: string,
  rate: number,
  onSamples: (samples: Float32Array) => void,
  signal?: AbortSignal,
): Promise<void> {
  let carry = Buffer.alloc(0);
  await runTool(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-af",
      `aresample=${rate}:async=1:first_pts=0`,
      "-ac",
      "1",
      "-f",
      "f32le",
      "-",
    ],
    {
      signal,
      onStdout: (chunk) => {
        const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        const whole = buf.length - (buf.length % 4);
        // Copy so the floats are 4-byte aligned whatever the chunk's offset.
        const aligned = new Float32Array(new Uint8Array(buf.subarray(0, whole)).buffer);
        carry = Buffer.from(buf.subarray(whole));
        if (aligned.length) onSamples(aligned);
      },
    },
  );
}

/** Write the first audio stream as a 16-bit mono WAV at `rate` (what whisper.cpp reads). */
export async function writeWav(
  file: string,
  out: string,
  rate: number,
  signal?: AbortSignal,
): Promise<void> {
  await runTool(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-af",
      `aresample=${rate}:async=1:first_pts=0`,
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      out,
    ],
    { signal },
  );
}
