# Spike: render pipeline

**Target (SPEC §14):** 30 s of 1080×1920 @ 30 fps, three animated layers plus a subject composite,
renders in ≤ 3 min on an M1 Air, and is frame-exact across two runs.

**Result: pass on the test machine (Apple M2), not yet measured on an M1 Air.** 100 s per render,
which leaves 80 s of headroom against the target. Both runs were frame-exact, and in fact
byte-identical.

## Hardware and versions

|         |                                                                   |
| ------- | ----------------------------------------------------------------- |
| Machine | Apple M2, 8 cores (4P + 4E), 8 GB RAM, macOS (Darwin 27.0), arm64 |
| Browser | chrome-headless-shell 148.0.7778.97 (Chrome for Testing build)    |
| Driver  | puppeteer-core 26.0.0                                             |
| Encoder | ffmpeg 9.0.2 (Homebrew)                                           |
| Node    | 26.7.0                                                            |

The spec's reference machine is an M1 Air. Multi-core performance on an M2 is roughly 15–20%
higher, and a fanless Air throttles on long renders, so expect about 2–2.5 min there. That is
still under target. The run needs repeating on a real M1 Air before M1 ships.

## What was built

`spikes/render/`: a custom pipeline over headless Chromium, with no framework.

1. **Scene** (`scene.html`): three templates, each a pure function of `(frame, props, theme)`:
   an animated gradient with drifting blurred blobs, the oversized backdrop word (one per beat,
   with scale, rotation and fades), and word-timed captions with a pop plus a progress bar. There
   are no timers, `Date` or `Math.random`. A strict CSP and request interception block all
   network access (SPEC §9).
2. **Two passes**, with the subject composited outside the DOM (SPEC §8):
   - `bg` is opaque: the background and the backdrop word.
   - `fg` is transparent: the captions.
     Each pass is split across 3 workers (pages in one browser), so 6 pages render at once. The
     loop is `renderFrame(n)`, then `Page.captureScreenshot` (PNG), then the PNG is piped into an
     ffmpeg FFV1 segment. Segments are joined by stream copy.
3. **Composite and encode** (one ffmpeg call): the subject is scaled, the matte is merged in as
   alpha, and the output is `bg · subject · fg`, encoded as H.264 CRF 18 with AAC audio. The
   fixture subject is a 1080×1920 test pattern with a moving, blurred block as its matte.

## Results (900 frames, 3 workers per pass)

| Run |   Total | Browser passes | Composite + encode | Capture time per frame\* |
| --- | ------: | -------------: | -----------------: | -----------------------: |
| 1   | 102.4 s |         68.7 s |             33.6 s |                   132 ms |
| 2   |  99.8 s |         68.2 s |             31.6 s |                   128 ms |

\* Wall time of `captureScreenshot` per frame while 6 pages capture at once.

**Determinism.** Comparing per-frame MD5s from `ffmpeg -f framemd5` across the two runs:
bg pass 0/900 frames differ, fg pass 0/900, final 0/900. The two `final.mp4` files are also
byte-identical (same SHA-256).

## Variants tried (90-frame runs, start-up cost included)

| Variant                                | 90 frames | Note                                   |
| -------------------------------------- | --------: | -------------------------------------- |
| 2 workers per pass, shared browser     |    10.8 s |                                        |
| **3 workers per pass, shared browser** | **9.6 s** | chosen                                 |
| 4 workers per pass, shared browser     |     9.9 s | CPU-bound beyond 3                     |
| 3 workers per pass, one browser each   |    13.1 s | extra launch cost does not pay back    |
| 4 workers per pass, one browser each   |    11.3 s |                                        |
| 3 per pass, one browser each, JPEG bg  |     7.3 s | ~25% faster, but lossy bg intermediate |

PNG encoding inside Chromium is the main cost. JPEG for the opaque pass is a cheap fallback if
slower machines miss the target.

## Framework alternative (Revideo / Motion Canvas)

Not ported. The custom pipeline already meets the targets with plain DOM/CSS templates, which
are what skills are written in. It needs one small dependency (puppeteer-core, Apache-2.0) plus
a BSD-licensed browser build. Revideo and Motion Canvas are MIT, but both use a canvas
scene-graph authoring model, not HTML templates, and they bring a Vite build step into every
render. Their dependency trees are covered in [renderer-licence.md](renderer-licence.md).

## Decision

**Renderer: custom Chromium pipeline** (chrome-headless-shell driven by puppeteer-core, a virtual
clock, PNG capture, and ffmpeg compositing). Update SPEC §16.

## Follow-ups for Milestone 1

- Re-measure on an M1 Air and a 4-core x64 Windows laptop.
- Stream the bg pass straight into the compositor instead of writing an FFV1 intermediate.
  The bg file was 875 MB for 30 s, which strains the 4 GB minimum disk budget. This also removes
  most of the 32 s composite step from the critical path.
- Bundle fonts with skills (OFL) so frames are identical across machines, not only across runs.
- `stills` and `contact-sheet` modes reuse the same page with `renderFrame(n)` for arbitrary `n`.
