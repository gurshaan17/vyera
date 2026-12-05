# Spike: renderer licence

**Target (SPEC §14):** the chosen renderer and all of its transitive dependencies are
OSI-licensed.

**Result: pass for the npm tree.** The custom renderer's driver, puppeteer-core, and all 24
packages in its production tree are under OSI licences, with no copyleft. The browser binary
and ffmpeg are not npm packages and need packaging decisions for M1 (below).

## Method

`spikes/licences/run.ts` walks the installed production dependency tree of each root (the
`dependencies` and installed `optionalDependencies` of every package.json, resolved the way
Node resolves them). It classifies each package's SPDX `license` expression as:

- **osi:** OSI-approved. For `A OR B`, one OSI alternative is enough.
- **copyleft:** OSI-approved but copyleft (GPL, LGPL, MPL, EPL, …), so it needs a
  compatibility review against Apache-2.0 distribution.
- **fail:** missing, unknown, or not OSI-approved.

The framework candidates were installed into a scratch folder with `--ignore-scripts`, so
nothing ran and nothing was downloaded.

## npm results

| Root                                          | Packages | Licences                                        | Copyleft | Failing | Verdict  |
| --------------------------------------------- | -------: | ----------------------------------------------- | -------: | ------: | -------- |
| **puppeteer-core** (chosen renderer)          |       24 | MIT 15, Apache-2.0 4, ISC 4, BSD-3-Clause 1     |        0 |       0 | **Pass** |
| onnxruntime-node (matting runtime)            |       17 | MIT 14, BSD-3-Clause 1, ISC 1, MIT OR CC0-1.0 1 |        0 |       0 | Pass     |
| Revideo (`core` + `renderer`)                 |       60 | MIT 39, ISC 7, Apache-2.0 6, …                  |        5 |       1 | Review   |
| Motion Canvas (`core` + `2d` + `vite-plugin`) |       54 | MIT 46, Apache-2.0 4, …                         |        0 |       0 | Pass     |

Revideo's problems all come from bundled tooling:

- `@ffmpeg-installer/*` and `@ffprobe-installer/*` (LGPL-2.1) ship ffmpeg binaries.
- `@ffmpeg-installer/darwin-arm64` has no SPDX licence, only a URL.
- `lightningcss` (MPL-2.0) comes in through Vite.

Motion Canvas passes, but it was not chosen for the authoring-model reasons in
[render-pipeline.md](render-pipeline.md).

## Components outside npm

| Component                              | Licence                                                                                   | Status                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium (`chrome-headless-shell` 148) | Ships `LICENSE.headless_shell`: Chromium's BSD-3-Clause plus third-party notices (1.7 MB) | **Check in M1.** The build is Google's Chrome for Testing channel, and its `ABOUT` file says "Google Chrome" and points to the Chrome Terms of Service. Either download it on demand from Google (not redistributed by Vyera) or ship an open Chromium build.                                                                                       |
| ffmpeg                                 | LGPL-2.1+; **GPL-2.0+ when built with x264/x265**                                         | **Check in M1.** The Homebrew build used here is `--enable-gpl --enable-libx264 --enable-libx265`. A GPL ffmpeg can ship as a separate executable called over a process boundary, but the build and its notices must be chosen deliberately. Alternatives: an LGPL build with OpenH264 (BSD) or platform encoders (VideoToolbox, Media Foundation). |
| whisper.cpp                            | MIT                                                                                       | OK                                                                                                                                                                                                                                                                                                                                                  |
| ONNX Runtime                           | MIT                                                                                       | OK                                                                                                                                                                                                                                                                                                                                                  |
| RVM model                              | GPL-3.0                                                                                   | Never bundle; download on demand. See [matting.md](matting.md).                                                                                                                                                                                                                                                                                     |
| MODNet model                           | Apache-2.0                                                                                | OK, but not used: it failed the quality bar.                                                                                                                                                                                                                                                                                                        |

## Decision

The renderer (puppeteer-core plus the custom pipeline) meets the licence target. Record in
SPEC §16:

- The renderer's npm tree must stay OSI-only. Turn this script into the CI licence check SPEC §11
  asks for, failing on any `fail` and on any `copyleft` without an explicit allowlist entry.
- The browser and ffmpeg are **runtime dependencies located or downloaded by `runtime`**, not
  vendored. Their licences are shown by `vyera doctor`. The exact ffmpeg build is an M1
  packaging decision.
