# Spike: transcription

**Targets (SPEC §14):** median word-boundary error ≤ 80 ms on fixtures; ≤ 1× real time with the
base model on CPU.

**Result: pass on synthetic fixtures, when whisper.cpp's DTW token timestamps are used.**

- **Accuracy:** median boundary error is 49–55 ms across 1,054 boundaries, on voices and pacing
  that were held out from calibration. The default (non-DTW) whisper timestamps **fail**: their
  median is 158–168 ms.
- **Speed:** 0.09–0.16× real time on CPU. A 45 s clip transcribes in 4–6 s.
- **Caveat:** the fixtures are TTS speech with exact ground truth. The result still needs
  confirming on real recordings with hand-labelled boundaries before M1 ships (see Follow-ups).

## Hardware and versions

Apple M2, 8 GB RAM, macOS (Darwin 27.0). whisper.cpp 1.9.5 (Homebrew `whisper-cli`), model
`ggml-base.en.bin` (MIT), CPU only (`-ng`), 4 threads.

## Fixtures

`spikes/fixtures/make.ts` builds the same 88-word passage with three macOS voices (Samantha,
en-US; Daniel, en-GB; Karen, en-AU). Each word is synthesised on its own and trimmed to its
−40 dBFS edges, so every word boundary is known to the sample. There are two layouts:

- **gapped:** 20–140 ms pauses between words and 250–500 ms after punctuation (45–52 s of audio).
- **tight:** words butted together (0–10 ms) and 120–200 ms after punctuation (38–44 s). There is
  no silence inside a phrase, so energy-based tricks cannot succeed by finding gaps between words.

## Strategies

| Strategy       | How word boundaries are derived                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whisper`      | whisper.cpp token timestamps (`offsets.from/to`), with tokens grouped into words                                                                                                            |
| `whisper+snap` | the same, with each boundary snapped to the nearest speech onset/offset (10 ms RMS envelope, −40 dB) within ±200 ms                                                                         |
| `dtw`          | whisper.cpp `--dtw base.en` token times (cross-attention alignment). A word's first and last token times sit a steady ~180 ms inside the word, so start = d0 − 173 ms and end = d1 + 187 ms |
| `dtw+snap`     | `dtw`, then snapped within ±120 ms                                                                                                                                                          |

The two DTW constants were fitted on **gapped Samantha only**. The other five fixtures are held
out.

## Results (median absolute error of all word starts and ends)

| Fixture                | whisper | whisper+snap |       dtw | dtw+snap |
| ---------------------- | ------: | -----------: | --------: | -------: |
| samantha (calibration) |  102 ms |         6 ms |     40 ms |     4 ms |
| daniel                 |  149 ms |         8 ms |     59 ms |     6 ms |
| karen                  |  258 ms |       249 ms |     58 ms |     5 ms |
| samantha-tight         |  113 ms |        92 ms |     42 ms |    36 ms |
| daniel-tight           |  166 ms |       149 ms |     55 ms |    65 ms |
| karen-tight            |  197 ms |       195 ms |     50 ms |    47 ms |
| **All gapped (528)**   |  168 ms |        33 ms | **55 ms** |     5 ms |
| **All tight (526)**    |  158 ms |       145 ms | **49 ms** |    48 ms |
| p90, all tight         |  357 ms |       375 ms |    171 ms |   187 ms |

All 88 words were recognised in every fixture except karen-tight (87/88).

What the numbers say:

- Plain whisper timestamps drift inside a segment (by up to a second on the Karen voice), and
  their median misses the target on every fixture.
- Snapping only helps when there is silence between words. Its 5 ms figure on gapped audio comes
  from the fixture, not from the method, and it does nothing on tight audio. Real speech looks
  much more like `tight`.
- DTW does not drift. It meets the target on every held-out fixture, gapped or tight, with no
  help from silence.

## Speed (CPU, 4 threads, `-ng`)

| Fixture        |  Audio | Default decode |      With DTW |
| -------------- | -----: | -------------: | ------------: |
| samantha       | 45.7 s |  4.3 s (0.09×) | 4.7 s (0.10×) |
| daniel         | 52.1 s |  4.6 s (0.09×) | 7.0 s (0.13×) |
| karen          | 50.1 s |  4.6 s (0.09×) | 5.5 s (0.11×) |
| samantha-tight | 37.7 s |  5.9 s (0.16×) | 5.3 s (0.14×) |

Every run is well under 1× real time.

## Decision

- `words` analyser: whisper.cpp with **DTW token timestamps** (`--dtw <model>`, flash attention
  off). Derive word start/end from the first and last token times plus calibrated offsets. Store
  the result in integer milliseconds (SPEC §6.4).
- Use the `silence` analyser's onsets as a secondary refinement only at phrase edges, where real
  silence exists.
- Keep `base.en` as the default model. A larger model is not needed to meet the target.

## Follow-ups for Milestone 1

- **Real speech:** hand-label word boundaries on 3–5 real talking-head clips we have rights to,
  then re-check the target and re-fit the two DTW offsets. TTS fixtures are a lower bound on
  difficulty.
- The p90 (~170 ms) shows occasional outliers. Caption display should round to whole words and
  never cut mid-word on a bad estimate.
- Ship whisper.cpp as a pinned binary or library (SPEC §10). The spike used Homebrew's.
- Non-English models (`base` multilingual) need their own DTW preset and offsets.
