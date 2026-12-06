# Spike: matting

**Targets (SPEC §14):** ≥ 8 fps at 540×960 on CPU (M1 Air); ≥ 4 fps on a 4-core x64 Windows
laptop; visually clean hair edges on 3 fixtures.

**Result: pass for speed and quality on the test machine, with one licence issue to settle.**

- **Speed:** Robust Video Matting (RVM) runs at 26 fps on CPU on an Apple M2, about 3× the
  target, and holds 26.5 fps over a sustained 846-frame run. Limited to 2 threads it still runs
  at 18 fps.
- **Quality:** edges are clean on all 3 real-footage fixtures, including through a focus pull.
- **Not measured:** the M1 Air and the 4-core x64 Windows laptop. Both need real hardware.
- **Licence:** RVM is **GPL-3.0** (code and released weights). See the decision below.

## Hardware and versions

Apple M2 (4P + 4E cores), 8 GB RAM, macOS (Darwin 27.0), Node 26.7.0, onnxruntime-node 1.31.1
(CPU execution provider unless noted), ffmpeg 9.0.2.

## Fixtures

Three 540×960 vertical crops from _Tears of Steel_ (CC-BY 3.0, © Blender Foundation,
mango.blender.org). These are real actors in real outdoor light, against busy, out-of-focus
backgrounds. `spikes/fixtures/download.sh` rebuilds them.

| Fixture      | Frames | What it tests                                                                           |
| ------------ | -----: | --------------------------------------------------------------------------------------- |
| `tos-hair-1` |    106 | Extreme frontal close-up: dark hair against foliage, subject touching the frame edges   |
| `tos-hair-2` |     60 | Profile; a rack focus blurs the subject mid-shot                                        |
| `tos-hair-3` |    141 | Full figure: ponytail and loose strands, busy street, a railing in front of the subject |

## Models

| Model                | Licence    | Input                                   | Notes                                   |
| -------------------- | ---------- | --------------------------------------- | --------------------------------------- |
| RVM MobileNetV3 fp32 | GPL-3.0    | 540×960, `downsample_ratio` 0.375       | Recurrent: carries state between frames |
| MODNet (ONNX export) | Apache-2.0 | 512×896 (sides must be multiples of 32) | Per frame, portrait matting             |

MODNet was added because of RVM's licence. It is the obvious permissively licensed alternative.

## Speed (decode → preprocess → inference → write; first 3 frames excluded)

| Model / setting                        |       hair-1 |       hair-2 |       hair-3 | Median inference |
| -------------------------------------- | -----------: | -----------: | -----------: | ---------------: |
| **RVM, ratio 0.375, all threads**      | **26.1 fps** | **26.1 fps** | **25.6 fps** |            34 ms |
| RVM, ratio 0.375, sustained 846 frames |              |              |     26.5 fps |            35 ms |
| RVM, 4 threads                         |     27.7 fps |              |     25.0 fps |            32 ms |
| RVM, 2 threads                         |     18.2 fps |              |     18.3 fps |            52 ms |
| RVM, ratio 0.25                        |     45.1 fps |              |     43.9 fps |            19 ms |
| RVM, ratio 0.5                         |     17.1 fps |              |     16.9 fps |            55 ms |
| RVM, CoreML execution provider         |     21.5 fps |              |     21.9 fps |            42 ms |
| MODNet, all threads                    |      3.2 fps |      2.6 fps |      2.4 fps |       300–400 ms |

Notes:

- The 2-thread figure is a rough stand-in for a weaker machine. Apple P-cores are not x64
  laptop cores, so the Windows target still needs a real measurement. With 2× headroom at
  2 threads, ≥ 4 fps on 4 x64 cores looks very likely.
- The CoreML execution provider was slower than plain CPU here, so CPU stays the default. A
  hardware-acceleration pass (CoreML with fp16 and static shapes, DirectML, CUDA) can come
  later; it is not needed to meet the target.
- `downsample_ratio` 0.25 nearly doubles speed. It is the obvious "light" setting for machines
  below the recommended spec (SPEC §12), so it may make a separate light model unnecessary.

## Quality

Each review sheet shows frames 4, 24 and 44: subject over flat green on the left, the raw alpha
on the right. The top row is RVM, the bottom row MODNet.

|                                   |                                                                                                                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![hair-1](img/matting-hair-1.jpg) | **hair-1.** RVM: clean; a soft edge where the cheek meets the frame edge. MODNet: holes through the face.                                                                                          |
| ![hair-2](img/matting-hair-2.jpg) | **hair-2.** RVM keeps the subject as he goes out of focus. MODNet loses him entirely once he defocuses.                                                                                            |
| ![hair-3](img/matting-hair-3.jpg) | **hair-3.** RVM: clean silhouette, ponytail kept. The railing in front of her is cut out (it is classed as background), as is the gap between her legs. MODNet: background bleeding at the bottom. |

At 2× zoom (below; RVM over magenta), hair edges are soft and natural with no visible halo,
apart from a faint trace of background colour beside the ponytail.

![zoom](img/matting-hair-zoom.jpg)

**Verdict:** RVM gives clean hair edges on 3/3 fixtures. MODNet is not usable as a fallback:
it is roughly 10× slower and fails on defocus and close-ups.

## Licence: RVM is GPL-3.0

GPL-3.0 is OSI-approved, but Vyera is Apache-2.0. Bundling RVM's weights or code into Vyera's
packages or standalone binary would make that distribution GPL-3.0.

**Decision (confirmed for M1; the legal opinion in point 4 is still due before a public release):**

1. Keep RVM as the default `matte` analyser, but **never bundle it**. It is downloaded on demand
   (SPEC §10 already plans this) from its upstream release, checksum-pinned, and the download
   prompt states its licence. Vyera's own code does not copy any RVM code: the ONNX graph is
   loaded as data by ONNX Runtime (MIT).
2. Record the model's licence in the model manifest, and show it in `vyera doctor`.
3. Before M1, evaluate a **permissively licensed fallback** for users or distributors who want
   no GPL components (MediaPipe selfie segmentation and other Apache/MIT models). MODNet, the
   obvious candidate, failed here.
4. Get a short legal opinion on whether on-demand download is enough, then update SPEC §16
   either way.

## Follow-ups for Milestone 1

- Measure on an M1 Air and a 4-core x64 Windows laptop.
- Find a permissive fallback model (point 3 above).
- Recurrent state: reset RVM state at every cut, so the matte does not smear across edits.
- Foreground occluders (the railing) are background to RVM. That is fine for `backdrop`, but
  worth a note in the skill authoring guide.
