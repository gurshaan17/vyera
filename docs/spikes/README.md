# Milestone 0 spikes

Each spike has a short report here, measured against the pass/fail targets in
[SPEC §14](../SPEC.md#14-roadmap). The decisions taken are recorded in SPEC §16.

All measurements so far were taken on one machine: an Apple M2 (8 cores, 8 GB). The spec's
reference machines, an M1 Air and a 4-core x64 Windows laptop, have **not** been measured yet.
Each report says where that matters.

| Spike            | Target                                                                         | Result on Apple M2                                                         | Report                                     |
| ---------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------ |
| Render pipeline  | 30 s 1080×1920 @ 30 fps, 3 layers + subject, ≤ 3 min on an M1 Air; frame-exact | **Pass:** 100 s; 0/900 frames differ, byte-identical                       | [render-pipeline.md](render-pipeline.md)   |
| A/V sync         | ≤ 1 frame offset on the flash/clap fixture                                     | **Pass:** 0.00 frames on 4 fixtures (30, 29.97, VFR, container offset)     | [av-sync.md](av-sync.md)                   |
| Matting          | ≥ 8 fps at 540×960 on CPU; ≥ 4 fps on 4-core x64; clean hair on 3 fixtures     | **Pass on M2:** 26 fps, clean on 3/3. x64 not measured. **RVM is GPL-3.0** | [matting.md](matting.md)                   |
| Transcription    | Median word-boundary error ≤ 80 ms; ≤ 1× real time on CPU                      | **Pass (TTS fixtures):** 49–55 ms with DTW timestamps; 0.1× real time      | [transcription.md](transcription.md)       |
| Cut + re-time    | Zero caption drift after 20 random cuts                                        | **Pass:** property test, 6,000 edit states                                 | [cut-retime.md](cut-retime.md)             |
| Renderer licence | Renderer and transitive deps OSI-licensed                                      | **Pass (npm):** 24/24 OSI. Chromium and ffmpeg builds go to M1 packaging   | [renderer-licence.md](renderer-licence.md) |

## Still open before Milestone 1 ships

- Get a legal opinion on downloading RVM (GPL-3.0) on demand, and pick a permissively licensed
  fallback matting model.
- Re-check transcription on real recordings with hand-labelled word boundaries.
- Choose the Chromium and ffmpeg builds Vyera will download, and their licences.

## Running the spikes

The spike code lives in [`spikes/`](../../spikes). It is throwaway measurement code; anything
worth keeping moves into `packages/core` with tests. The cut + re-time spike already has.

```sh
pnpm install
pnpm --filter @vyera/spikes download      # models + film crops, SHA-256 pinned (~420 MB)
pnpm --filter @vyera/spikes fixtures      # synthetic fixtures (speech needs macOS `say`)
pnpm --filter @vyera/spikes render        # needs chrome-headless-shell (see render/run.ts)
pnpm --filter @vyera/spikes matting
pnpm --filter @vyera/spikes transcription # needs whisper-cli on PATH
pnpm --filter @vyera/spikes av-sync
pnpm --filter @vyera/spikes licences
pnpm test                                 # includes the cut + re-time property test
```

Every spike needs ffmpeg on PATH. Outputs go to `spikes/.out/` (gitignored).

## Deferred

- **Reference-hardware runs** (render and matting on an M1 Air and a 4-core x64 Windows
  laptop). Deferred on 2026-12-06. The M2 results leave about 2× headroom on the render target
  and 3× on matting, so M1 work proceeds on them. Re-run before the first public release.
