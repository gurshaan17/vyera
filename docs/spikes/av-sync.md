# Spike: A/V sync

**Target (SPEC §14):** audio-visual offset ≤ 1 frame on the flash/clap fixture.

**Result: pass.** The measured offset is 0.00 frames on all four fixtures, after normalising,
five cuts, compositing, mixing with loudness normalisation, and AAC muxing. Every flash also
lands on exactly the frame `CutMap` predicts.

The spike also caught two real bugs. The pipeline avoids both, and the tests keep them out.

## Hardware and versions

Apple M2, 8 GB RAM, macOS (Darwin 27.0), ffmpeg 9.0.2, Node 26.7.0.

## Fixtures (`spikes/fixtures/make.ts`)

A white flash frame and a 10 ms 2 kHz click start together every 2 s (source frames
45, 105, … 345).

| Fixture            | What it tests                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flash-30.mp4`     | 30 fps CFR, the baseline                                                                                                                               |
| `flash-ntsc.mp4`   | 30000/1001 fps: 1601.6 audio samples per frame, so cut boundaries never fall on a whole sample                                                         |
| `flash-vfr.mp4`    | Every 7th frame dropped with timestamps kept, like a phone recording                                                                                   |
| `flash-offset.mov` | The audio stream starts 0.18 s into the container, with its content trimmed to match, so presentation is in sync but the streams do not start together |

## Pipeline under test (`spikes/av-sync/run.ts`)

Video and audio go through separate ffmpeg calls, as the renderer and mixer will (SPEC §6.1):

1. **probe:** nominal fps, VFR flag, per-stream start times.
2. **normalise:** CFR video at the project timebase; PCM audio with
   `aresample=async=1:first_pts=0`, so audio sample 0 is video time 0.
3. **cut:** five keep ranges via `@vyera/core`'s `CutMap`. Video is trimmed by frame index;
   audio by sample, at `floor(frame · 48000 · den / num)`.
4. **render:** the subject composited over a background with a matte (the render spike's
   filter path).
5. **mix:** voice plus a quiet bed, `loudnorm` to −14 LUFS, resampled back to 48 kHz.
6. **mux:** H.264 + AAC in MP4.

Measurement works the way a player does: flash onsets come from video frame timestamps, and
click onsets from decoded samples plus the audio stream's start time.

## Results

| Fixture      | Source | Pipeline (`fps` filter) | Flash frames vs `CutMap` |                  `-fps_mode cfr` instead |        Naive audio extraction |
| ------------ | -----: | ----------------------: | ------------------------ | ---------------------------------------: | ----------------------------: |
| flash-30     |   0.00 |                **0.00** | exact                    |                                     0.00 |                          0.00 |
| flash-ntsc   |   0.00 |                **0.00** | exact                    |                                     0.00 |                          0.00 |
| flash-vfr    |   0.00 |                **0.00** | exact                    | **1.00** (5 of 6 flashes one frame late) |                          0.00 |
| flash-offset |   0.00 |                **0.00** | exact                    |                                     0.00 | **5.36** (audio 179 ms early) |

All offsets are the maximum absolute offset in frames. On every fixture, the flashes land on
timeline frames 45, 75, 105, 143, 203 and 232, exactly as `CutMap.sourceToTimeline` predicts.
Each fixture runs through the pipeline in 3–5 s.

## Bugs the spike found

1. **`-fps_mode cfr` drifts on VFR input.** ffmpeg's muxer-level CFR conversion tolerates up to
   about one frame of drift before it duplicates or drops a frame, so flashes landed one frame
   late. The `fps` filter, which places each frame in the nearest output slot, is exact.
   **Normalise with `-vf fps=<num>/<den>`, never `-r` / `-fps_mode cfr`.**
2. **Separate-stream audio loses container offsets.** Extracting the audio on its own (as a
   separate mixer does) without aligning it to video time 0 throws away the stream's start time,
   and the audio comes out 0.18 s (5.4 frames) early. **Normalise audio with
   `aresample=async=1:first_pts=0` in the same ffmpeg call that reads the video**, so both
   streams share one clock before they are ever split.

## Decision

Adopt the six-stage path above, including the two rules from the bugs. Audio cut boundaries use
`floor(frame · 48000 · den / num)`. Fractional-sample rates such as 29.97 fps showed no
measurable drift over five cuts.

## Follow-ups for Milestone 1

- Turn this into the golden A/V test SPEC §11 asks for, running in CI on all three operating
  systems, with smaller fixtures committed.
- Add a rotated phone clip (rotation metadata) and a 25 fps PAL clip to the fixture set.
- Run the full Chromium render stage instead of the ffmpeg stand-in once the renderer lives in
  `packages/core`. The render spike has already shown that its frames map 1:1.
