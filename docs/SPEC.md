# Vyera: Project Specification

Version 0.2 · Open source (Apache-2.0) · The founding brief for building Vyera

> Changes from 0.1: independent naming throughout; separation of _edit decisions_ from _look_
> (themes); three-layer architecture (analysis → edit → render) with capability-driven
> analysis; frame-based timebase; revision history; proxy previews and contact sheets;
> two-tier MCP surface with render jobs; skill security model; golden-file testing; brand kit;
> caption correction; platform-ready export. New sections: Differentiation, Minimum spec,
> Privacy, Glossary, and measurable Milestone 0 targets. Open questions from 0.1 resolved in §16.

---

## 1. What Vyera is

Vyera is an open-source video editing engine plus a library of installable **skills** that lets
an AI agent (Claude Code, Claude Desktop, Codex, or any MCP-capable client) turn a raw, unedited
short clip into a finished vertical short: tight cuts, word-timed captions, motion graphics,
sound effects, music and camera moves. Everything is made on the user's own computer.

The user never opens an editor. They install Vyera once, hand the agent a clip and a skill name,
and get back an MP4 ready to post. Revisions are conversational ("make that word orange",
"drop the music", "cut the first sentence", "same edit, but in a different look").

Every skill is free, every part of the engine is inspectable, and anyone can write and share
new skills and themes.

## 2. Goals

**Main goal:** make a professional-looking short-form edit as easy as one command, with no
subscription, no account, no upload and no editing knowledge — and keep every part of it open to
inspect, extend and share.

Supporting goals:

1. **Free and open.** Engine and all first-party skills under Apache-2.0. No paywalled skills,
   no credits, no sign-in, no licence server.
2. **Local-first.** Footage, transcripts, analysis, intermediate files and renders never leave
   the machine. Network use is limited to the user's own AI agent and one-time, checksummed
   model/asset downloads. (See §13 Privacy.)
3. **Agent-native and token-light.** The interface is an MCP server plus skill recipes. The agent
   reads a compact transcript and a single contact-sheet image, never the video.
4. **Skills and themes are the unit of contribution.** A new look is a folder; most new looks
   are a single theme file extending an existing skill. No core changes required.
5. **Reliable first run.** One install command, automatic `doctor`, clear progress. Treated as a
   feature, not an afterthought.
6. **Reproducible.** A project folder fully determines its render. Same inputs, same frames.

## 3. Differentiation

Vyera's position is not "another AI editor"; it is **the open engine that agent-driven editing
runs on**.

|                        | Vyera                                            | Hosted AI clip tools   | Subscription desktop editors | Closed agent-editing plugins    |
| ---------------------- | ------------------------------------------------ | ---------------------- | ---------------------------- | ------------------------------- |
| Cost                   | Free                                             | Subscription / credits | Subscription                 | Subscription or one-off licence |
| Footage leaves machine | Never                                            | Always (upload)        | Often (cloud features)       | Usually not                     |
| Account required       | No                                               | Yes                    | Yes                          | Usually (licence sign-in)       |
| Looks                  | Unlimited, community-written, inheritable themes | Fixed presets          | Templates                    | Fixed, vendor-authored set      |
| Edit format            | Open, documented JSON                            | Proprietary            | Proprietary                  | Proprietary                     |
| Engine                 | Open source                                      | Closed                 | Closed                       | Closed                          |
| Interface              | Any MCP agent + CLI                              | Web app                | GUI                          | One or a few agents             |

Concrete consequences that should show up in the product:

- **Restyle without re-editing.** Because decisions and look are separate (§6.2), the same cut
  can be re-rendered in any theme instantly.
- **Your brand everywhere.** A personal brand kit (§5.3) applies to every skill.
- **Fix anything by hand.** The project JSON is human-readable; power users and other tools can
  edit it directly.
- **Write a look in an afternoon.** A theme is colours, fonts, motion curves and a sound palette
  — no video code.

## 4. Non-goals (v1)

- A desktop timeline editor or GUI (a read-only preview page is in scope; see M2).
- Long-form editing. Focus: 10–90 s clips, vertical first.
- Cloud rendering, hosted service, accounts, telemetry by default.
- Generative video models. Script-to-film (M4) composes user/stock/generated _stills_.
- Presets that imitate a named, real creator. "Learn a style" produces a theme the user owns,
  derived only from videos the user supplies.

## 5. Users and journey

### 5.1 Target users

- Creators and founders recording talking-head clips on a phone who want polished shorts without
  learning an editor.
- Developers already living in an agent/CLI workflow.
- Designers and motion artists who want to publish looks as themes or skills.

### 5.2 Journey

1. **Install.** One command (`npx vyera init` for developers; a standalone binary installer for
   everyone else from M1). It installs the engine into `~/.vyera/`, registers the MCP server with
   supported AI apps it finds, installs the starter skill, runs `vyera doctor`, and asks the user
   to restart their AI app. Alternative: paste "read https://vyera.dev/install and set up Vyera"
   into the agent.
2. **Add skills (optional).** `vyera add <name>` or `vyera add github.com/someone/their-skill`.
   Installing from a URL shows the skill's declared permissions (§9) before copying.
3. **Make a video.** `/backdrop ~/Desktop/take1.mov`, or plain words: "make take1.mov into a
   short with the backdrop skill".
4. **Behind the scenes.** The agent loads the skill recipe, calls `vyera_make` (or the
   fine-grained tools), checks a contact sheet, and fixes anything that looks wrong.
5. **Revise.** Conversational changes become validated patches; each creates a revision.
   "Go back two versions" and "show me v3 vs v5" work.
6. **Output.** A platform-ready MP4 plus the project folder (`take1.vyera/`), an `.srt`, and a
   cover frame.

First run downloads only the models the chosen skill needs (§6.3), with progress. After that,
editing is fully offline.

### 5.3 Product features (v1 scope)

| Feature                       | Description                                                                                                  | Milestone                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| One-call edit                 | `vyera_make(clip, skill)` runs the skill's default recipe end to end.                                        | M1                                 |
| Restyle                       | Re-render the same edit decisions with a different theme/skill.                                              | M1 (schema), M2 (UX)               |
| Revision history              | Every update is a numbered revision; revert and diff are tools.                                              | M1                                 |
| Proxy preview + contact sheet | Fast low-res render and one image of 6–9 annotated frames for self-check.                                    | M1                                 |
| Caption correction            | `vyera_fix_words` and a personal glossary used to bias transcription.                                        | M1                                 |
| Brand kit                     | `~/.vyera/brand.json`: logo, palette, fonts, handle, CTA end card, banned words. Applied by every skill.     | M2                                 |
| Platform export               | Safe-zone aware layout per platform; burned-in captions + `.srt`; cover frame; loudness target per platform. | M1 (safe zones, srt), M2 (presets) |
| Input kinds                   | Talking head, screen recording, podcast two-shot, faceless/voice-over. Skills declare which they support.    | M1 (talking head), M3 (rest)       |
| Learn a style                 | From user-supplied references, generate a draft theme + recipe the user owns and edits.                      | M4                                 |
| Script-to-film                | Scenes from a script/topic using stills, voice-over and the same caption/motion system.                      | M4                                 |

## 6. Architecture

### 6.1 Overview

```
            user's AI agent (Claude Code / Claude Desktop / Codex / any MCP client)
                     │ reads skill recipe            │ calls MCP tools
                     ▼                               ▼
              SKILL.md (recipe)          Vyera MCP server  ── thin adapter
                                                     │
                     Vyera CLI ── thin adapter ──────┤
                                                     ▼
 ┌──────────────────────────── @vyera/core (library) ─────────────────────────────┐
 │                                                                                 │
 │  1. ANALYSIS (cached, content-addressed)   2. EDIT (project folder)            │
 │     probe · normalise · transcribe ·          project.json  (decisions + look) │
 │     silence · beats · matte · faces           revisions/    (history)          │
 │     planner: compute only what's needed       validated by @vyera/schema       │
 │                                  │                     │                       │
 │                                  └──────────┬──────────┘                       │
 │                                             ▼                                  │
 │  3. RENDER   compose (scene graph from skill templates + theme)                │
 │              → frame renderer (deterministic browser) → subject composite      │
 │              → audio mix (voice, SFX, ducked music, loudness) → ffmpeg encode   │
 │              modes: proxy | stills | contact-sheet | final                     │
 │                                                                                 │
 │  shared: skills/themes loader · assets resolver · jobs · doctor                │
 └─────────────────────────────────────────────────────────────────────────────────┘
        │            │               │                    │
     ffmpeg      whisper.cpp     ONNX Runtime       headless Chromium
```

**Design rules**

1. `@vyera/core` is a library. CLI and MCP are thin adapters with no business logic; every MCP
   tool has a CLI equivalent.
2. `@vyera/schema` is the contract. It is written first and every package depends on it.
3. Analysis is never repeated. Results are cached by source content hash + analyser version.
4. The project folder is the single source of truth. Render is a pure function of
   (project, analysis, skill version, engine version).

### 6.2 The three layers

**Analysis** — facts about the source media. Immutable, cached under
`~/.vyera/cache/<sha256-of-source>/<analyser>@<version>/`.

| Analyser    | Output                                                                             |
| ----------- | ---------------------------------------------------------------------------------- |
| `probe`     | Duration, fps, resolution, rotation, audio streams, VFR flag.                      |
| `normalise` | Constant-frame-rate, rotation-applied mezzanine file (only if needed).             |
| `words`     | Word-level transcript with confidences (whisper.cpp). Biased by the user glossary. |
| `silence`   | Speech/silence intervals and loudness envelope.                                    |
| `beats`     | Music beat grid (for music the skill selects).                                     |
| `matte`     | Per-frame subject alpha (RVM via ONNX Runtime; lighter fallback).                  |
| `faces`     | Face box track for framing and safe-zone placement.                                |

**Edit** — the user's decisions, separated into two independent halves:

- **Decisions**: what happens _when_ — cuts, emphasis words, beats to hit, camera events, B-roll
  moments, SFX cues, which captions are shown. Theme-independent.
- **Look**: how it appears — skill + theme reference plus overrides (colours, fonts, motion,
  sound palette).

Changing the look never invalidates decisions, which is what makes restyle instant. Each layer
records `origin: "skill" | "user"`; re-running a skill regenerates only `skill`-origin items, so
manual edits survive.

**Render** — pure output. Modes:

| Mode            | Purpose                                                                | Typical cost  |
| --------------- | ---------------------------------------------------------------------- | ------------- |
| `stills`        | Exact frames at given times.                                           | Seconds       |
| `contact-sheet` | One image with 6–9 timestamped frames; the agent's default self-check. | Seconds       |
| `proxy`         | 540×960, reduced effects, for quick human review.                      | ~25% of final |
| `final`         | Full quality, platform preset.                                         | Full          |

### 6.3 Capability-driven analysis

Skills declare what they need; the engine plans and runs only those analysers and fetches only
those models:

```json
"needs": ["words", "silence", "matte"]
```

A captions-only skill never downloads the matting model. `doctor` reports which installed skills
are runnable on this machine and why not.

### 6.4 Timebase

- The project has a **timebase** expressed as a rational fps (e.g. `[30, 1]`, `[30000, 1001]`).
- All times in `project.json` are **integer frames** on the edited timeline. Cuts reference the
  normalised source in source frames.
- Words in analysis are stored in milliseconds (source time); the engine maps them through cuts.
- The MCP and CLI accept and return **seconds** for ergonomics; conversion happens in core.
  This removes floating-point drift after repeated cuts.

### 6.5 Project folder

```
take1.vyera/
  project.json        current state (validated against @vyera/schema)
  revisions/
    0001.json         full snapshot + patch that produced it + message
    0002.json
  renders/
    take1.final.mp4
    take1.srt
    take1.cover.jpg
    contact-0002.jpg
  analysis.lock.json  analyser versions + cache keys used (reproducibility)
```

### 6.6 Project schema (sketch; normative version lives in `packages/schema`)

```json
{
  "vyera": "0.2",
  "timebase": { "fps": [30, 1] },
  "source": { "path": "../take1.mov", "sha256": "…", "kind": "talking-head" },
  "analysis": { "words": "words@1", "matte": "matte-rvm@1" },
  "output": { "size": [1080, 1920], "platform": "generic-vertical", "loudness": -14 },

  "decisions": {
    "cuts": [{ "from": 12, "to": 204 }, { "from": 237, "to": 426 }],
    "emphasis": [{ "word": 3, "strength": 1 }],
    "camera": [{ "at": 93, "move": "push-in", "amount": 1.08, "origin": "skill" }],
    "sfx": [{ "at": 0, "cue": "impact", "origin": "skill" }],
    "music": { "mood": "calm", "duck": true },
    "captions": { "enabled": true, "maxWordsPerLine": 3 },
    "wordFixes": { "wierd": "weird" }
  },

  "look": {
    "skill": { "name": "backdrop", "version": "0.1.0" },
    "theme": "backdrop/ink",
    "overrides": { "palette.accent": "#FF7A00" }
  },

  "layers": [
    {
      "id": "l1",
      "type": "template",
      "component": "backdrop/big-word",
      "from": 12,
      "to": 36,
      "props": { "text": "STOP" },
      "behindSubject": true,
      "origin": "skill"
    },
    { "id": "l2", "type": "captions", "style": "theme:captions", "origin": "skill" }
  ]
}
```

Layer primitives are a closed set — `text`, `captions`, `image`, `video`, `shape`, `template` —
with `template` as the extension point (a skill component plus props). Rules:

- Versioned; the engine refuses unknown **major** versions and migrates known minors.
- Transcript is referenced from analysis, never inlined, so the agent's read stays small.
- Every layer has a stable `id` so patches are precise.

### 6.7 MCP tool surface (two tiers)

**High level** — enough for any agent to produce a good result in one or two calls:

| Tool                                | Purpose                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `vyera_make(clip, skill, options?)` | Analyse, apply the skill's default recipe, render a contact sheet; returns project path + compact summary. |
| `vyera_render(project, mode, out?)` | Start a render job (`proxy`, `final`); returns `jobId`.                                                    |
| `vyera_job(jobId)`                  | Progress, ETA, result path or error.                                                                       |

**Fine grained** — for revisions and agents that want control:

| Tool                                                                      | Purpose                                                          |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `vyera_probe(path)`                                                       | Metadata + normalisation recommendation.                         |
| `vyera_transcript(project, range?)`                                       | Compact word list with indices (`3:Stop 4:doing …`).             |
| `vyera_apply_cuts(project, keep[])`                                       | Apply keep ranges (seconds or word indices); re-time everything. |
| `vyera_build(project)`                                                    | Regenerate `skill`-origin layers for current decisions.          |
| `vyera_update(project, patch, message)`                                   | Validated JSON patch; creates a revision.                        |
| `vyera_restyle(project, skill?, theme?)`                                  | Swap look, keep decisions.                                       |
| `vyera_fix_words(project, fixes)`                                         | Correct transcript words; optionally add to glossary.            |
| `vyera_history(project)` / `vyera_revert(project, rev)`                   | List and restore revisions.                                      |
| `vyera_contact_sheet(project, times?)` / `vyera_stills(project, times[])` | Visual self-check.                                               |
| `vyera_skills(action, name?)`                                             | List / info / load recipe.                                       |
| `vyera_doctor()`                                                          | Environment health.                                              |

Long work never blocks a tool call: renders are jobs, so clients with short tool timeouts work.

### 6.8 Core modules

| Module       | Responsibility                                                                             |
| ------------ | ------------------------------------------------------------------------------------------ |
| `analysis/*` | Analysers listed in §6.2, the planner, and the content-addressed cache.                    |
| `project`    | Load/save/validate project folders, revisions, patches, migrations.                        |
| `timeline`   | Frame math, cut mapping, word re-timing.                                                   |
| `skills`     | Discover, validate, resolve theme inheritance, check engine compatibility and permissions. |
| `compose`    | Build the scene graph from decisions + layers + theme + brand kit.                         |
| `render`     | Frame renderer, subject compositing, render modes, jobs.                                   |
| `audio`      | SFX placement, music selection, ducking, loudness normalisation.                           |
| `export`     | Platform presets, safe zones, `.srt`, cover frame.                                         |
| `assets`     | Resolve fonts/SFX/music/images; enforce licence metadata.                                  |
| `runtime`    | Locate/download ffmpeg, models, browser; checksums.                                        |
| `doctor`     | Environment and capability report (`--json` for CI).                                       |

## 7. Skills and themes

### 7.1 Skill folder

```
skills/backdrop/
  manifest.json       identity, engine range, needs, inputs, permissions, licences
  SKILL.md            the recipe the agent follows: cut rules, emphasis rules, timing, SFX map,
                      what to verify on the contact sheet, example prompts
  recipe.json         machine-readable defaults used by vyera_make (optional)
  templates/          web components rendered by the engine (HTML/CSS/JS)
  themes/
    ink.json          default theme
    daylight.json     { "extends": "backdrop/ink", "palette": { … } }
  assets/             fonts, SFX, textures — each with licence info
  examples/           before/after thumbnails for the gallery
```

### 7.2 manifest.json

```json
{
  "name": "backdrop",
  "version": "0.1.0",
  "engine": "^0.1",
  "description": "One oversized word behind the speaker on each key phrase, with tight captions.",
  "inputs": ["talking-head"],
  "needs": ["words", "silence", "matte"],
  "themes": ["ink", "daylight"],
  "defaultTheme": "ink",
  "extends": null,
  "permissions": { "network": false },
  "license": "Apache-2.0",
  "assetLicenses": [{ "path": "assets/fonts/", "license": "OFL-1.1", "source": "…" }]
}
```

### 7.3 Themes and inheritance

A theme is data only: palette, typography, motion curves/durations, caption style, SFX palette,
music moods, colour treatment. Themes and skills may `extends` another; resolution is a deep merge
with the child winning. The engine ships a `base` skill (clean captions, cuts, loudness) that most
skills extend. **Most community contributions should be a single theme file.**

### 7.4 Brand kit

`~/.vyera/brand.json` (optional) is merged last, above theme defaults but below project overrides:
logo, palette, fonts, handle, CTA end card, banned words, preferred caption casing. Skills choose
where brand elements appear via documented slots.

## 8. Rendering

- **Deterministic frame renderer** in headless Chromium driven by a virtual clock (no wall-clock
  animation); templates receive `(frame, props, theme)` and must be pure.
- **Subject compositing** happens outside the DOM: the engine renders background layers and
  foreground layers as separate passes, then composites with the matte (`bg · subject · fg`) in a
  WebGL pass or ffmpeg. Per-frame alpha never round-trips through the page.
- **Renderer decision (M0 spike):** a custom Chromium pipeline vs an OSI-licensed framework
  (Motion Canvas / Revideo, both MIT). Frameworks with source-available or company licences are
  excluded, because they conflict with Apache-2.0 redistribution.
- Audio is mixed separately and muxed by ffmpeg; A/V sync is verified in tests (§11).

## 9. Security model

Skills are third-party code that runs in a browser on the user's machine.

- Templates run with **no network** (strict Content-Security-Policy, request interception that
  denies everything outside the skill folder and the project's resolved assets).
- File access is limited to the skill folder, resolved assets and the frames the engine supplies.
- Skills never execute Node code; `manifest.json` cannot declare scripts or hooks.
- `vyera add <git-url>` shows name, author, declared permissions and asset licences, and asks for
  confirmation. Installs are pinned to a commit hash.
- Downloaded models and binaries are verified against checksums in the engine.

## 10. Install and storage

```
~/.vyera/
  engine/       installed engine (versioned)
  skills/       one folder per skill
  models/       models fetched on demand (checksummed, licence-recorded)
  bin/          ffmpeg/whisper binaries only if the system lacks suitable ones
  cache/        content-addressed analysis cache
  brand.json    optional brand kit
  glossary.txt  optional transcription glossary
  config.json
```

Distribution: `npx vyera init` in M1 **and** a standalone single-file binary (Node SEA or Bun
compile) from M1, so creators don't need Node.

## 11. Testing

- **Schema tests:** valid/invalid fixtures, migrations, patch validation.
- **Timeline tests:** property tests for cut mapping and re-timing (no drift, no overlaps).
- **Golden tests:** small committed fixture clips → expected `project.json` (after `vyera_make`
  with a fixed seed) and perceptual hashes of key frames from `stills` renders.
- **A/V sync:** a clap/flash fixture; assert audio onset vs visual flash within one frame.
- **CI matrix:** macOS, Windows, Linux; `vyera doctor --json` asserted in CI.
- Every asset added must have licence metadata; CI fails otherwise.

## 12. Minimum and recommended spec

|                          | Minimum                                       | Recommended                                      |
| ------------------------ | --------------------------------------------- | ------------------------------------------------ |
| OS                       | macOS 12+, Windows 10 (64-bit), Ubuntu 22.04+ | Latest macOS / Windows 11                        |
| CPU                      | 4 cores, x64 or arm64                         | Apple Silicon or 8+ core x64                     |
| RAM                      | 8 GB                                          | 16 GB                                            |
| Disk                     | 4 GB free (engine + models + cache)           | 10 GB free                                       |
| GPU                      | Not required                                  | Apple Silicon / CUDA / DirectML (faster matting) |
| Expected time, 30 s clip | ≤ 8 min end to end                            | ≤ 3 min end to end                               |

Skills that need `matte` show a warning on machines below the recommended spec and offer the
lighter model.

## 13. Privacy

- No telemetry by default. If ever added, it is opt-in, documented, and never includes media,
  transcripts or file paths.
- Network access occurs only for: the user's AI agent (outside Vyera's control), model/binary
  downloads, and `vyera add` from a URL. `vyera doctor` lists every endpoint Vyera may contact.
- `--offline` mode refuses all network access after setup.
- Transcripts sent to the agent are the minimum required (compact, ranged on request).
- The website (vyera.dev) uses no third-party trackers or advertising cookies (§14, website track).

## 14. Roadmap

**Milestone 0 — Spikes (with pass/fail targets)**

| Spike            | Target                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Render pipeline  | 30 s of 1080×1920 @ 30 fps, three animated layers + subject composite, renders in ≤ 3 min on an M1 Air; frame-exact across two runs. |
| A/V sync         | Audio-visual offset ≤ 1 frame on the flash/clap fixture.                                                                             |
| Matting          | ≥ 8 fps at 540×960 on CPU (M1 Air); ≥ 4 fps on a 4-core x64 Windows laptop; visually clean hair edges on 3 fixtures.                 |
| Transcription    | Word boundary error ≤ 80 ms median on fixtures; ≤ 1× real time with the base model on CPU.                                           |
| Cut + re-time    | Zero caption drift after 20 random cuts (property test).                                                                             |
| Renderer licence | Chosen renderer and all transitive deps OSI-licensed.                                                                                |

**Milestone 1 — MVP**

- Schema v0.2, project folders, revisions.
- Analysis layer with cache and planner (`probe`, `normalise`, `words`, `silence`, `matte`).
- Render modes: stills, contact sheet, proxy, final; jobs.
- CLI + MCP with both tool tiers.
- `base` skill and the `backdrop` skill end to end; restyle between two themes.
- Caption correction, safe zones, `.srt`, cover frame.
- `init`, `doctor`, npm install and standalone binary; README quick start; before/after demo.

**Milestone 2 — Skill platform**

- Stable manifest, `vyera add` (names and git URLs, pinned), permission prompt.
- Theme inheritance documented; skill authoring guide; template skill.
- Brand kit; platform export presets.
- `vyera preview` local page: plays proxy, shows project JSON and revision diff.
- 2–3 more first-party skills.

**Milestone 3 — Library**

- ~9 first-party skills covering explainers, podcasts, marketing, coaching, storytelling; input
  kinds beyond talking head.
- Shared, clearly licensed SFX and music library.
- Skill index (`vyera-skills` repo with `index.json`), gallery page.

**Milestone 4 — Style learning and script-to-film**

- Learn a style from user-supplied references → draft theme + recipe owned by the user.
- Script-to-film from stills, voice-over and the existing caption/motion system.

**Website track (vyera.dev)**

The public website is how people find Vyera, see what it makes, install it and learn to write
skills. It lives in the monorepo (`website/`) so docs and reference pages are generated from the
same source as the engine and never drift. It ships in stages alongside the engine milestones:

| Milestone | Website deliverable                                                                                                                                                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0        | One-page site: what Vyera is, the principles (free, local, open, agent-native), roadmap status, links to GitHub and the spec. Deployed on Vercel.                                                                                                                                                                                              |
| M1        | Full landing page: before/after demo video, quick start, supported AI apps, comparison table (§3), privacy statement (§13). Serves the installer (`/install` as agent-readable instructions, `/install.sh`, `/install.ps1`) with checksums. Docs: quick start, CLI reference, MCP tool reference, troubleshooting (`doctor` output explained). |
| M2        | Skill and theme authoring guide; schema reference generated from `@vyera/schema`; changelog generated from releases; `vyera preview` documentation.                                                                                                                                                                                            |
| M3        | Skill gallery generated from the skill index: one page per skill with before/after clips, themes, needs, input kinds, licences and the `vyera add` command. Contributor showcase.                                                                                                                                                              |
| M4        | Style learning and script-to-film guides; community showcase of user-submitted shorts (opt-in, with permission).                                                                                                                                                                                                                               |

Website rules:

- Static output only; no server, no accounts.
- No third-party trackers or advertising cookies. If analytics are used, they are cookieless and
  self-hostable, and the privacy page says exactly what is collected.
- Every demo clip on the site is made with Vyera itself, from footage we have rights to, and links
  to its project JSON so visitors can reproduce it.
- Install scripts are versioned and published with SHA-256 checksums; the page tells users how to
  verify them.
- Meets WCAG 2.2 AA; pages work without JavaScript except the video player.

## 15. Future

- Timeline export to open interchange formats (OTIO) for use in other editors.
- Optional lightweight timeline UI on top of the project JSON, if the community asks.
- Signed binaries; GPU acceleration paths.
- Landscape and square outputs; multi-clip and B-roll from the user's library.
- Auto-select the best skill for a clip.
- Community index with ratings and verified-licence badges.
- Batch mode over a folder.
- Multi-language transcription and captions, including right-to-left scripts.
- Stable plugin interfaces for custom analysers, TTS and music generators.

## 16. Decisions

| Question       | Decision                                                                                                                                                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language       | TypeScript on Node ≥ 20; standalone binary via Node SEA (Bun compile only if SEA fails on native addons).                                                                                                                                                                                                |
| Repo           | pnpm monorepo: `packages/{schema,core,cli,mcp}`, `website/`, `skills/*`, `docs/`, `examples/`.                                                                                                                                                                                                           |
| Licence        | Apache-2.0 (code). Assets: OFL / CC0 / CC-BY / permissive only, recorded per manifest.                                                                                                                                                                                                                   |
| MVP skill      | `backdrop` (oversized word behind the speaker, captions, camera, SFX, ducked music).                                                                                                                                                                                                                     |
| Launch clients | Claude Code: supported. Claude Desktop, Codex: best effort. Others: any MCP client.                                                                                                                                                                                                                      |
| Skill index    | A GitHub repo with `index.json`; static gallery later.                                                                                                                                                                                                                                                   |
| Renderer       | Custom Chromium pipeline via puppeteer-core; OSI-only npm tree (M0: render-pipeline.md).                                                                                                                                                                                                                 |
| MCP            | Official TypeScript MCP SDK, stdio transport.                                                                                                                                                                                                                                                            |
| Transcription  | whisper.cpp `base.en`; word bounds from DTW token times; fetched on demand (M0).                                                                                                                                                                                                                         |
| Matting        | RVM via ONNX Runtime on CPU, the default; GPL-3.0, so downloaded on demand and never bundled. A permissive fallback model is evaluated alongside (M0: matting.md).                                                                                                                                       |
| Timeline       | Keep ranges in integer source frames; words in integer ms (M0: cut-retime.md).                                                                                                                                                                                                                           |
| Normalise      | `fps` filter for CFR; audio aligned to video time 0 in the same call (M0: av-sync.md).                                                                                                                                                                                                                   |
| Binaries       | Located or fetched by `runtime`, never vendored. Chromium: the user's installed Chrome/Chromium, else `chrome-headless-shell` downloaded on demand from Google (pinned, checksummed). ffmpeg: the system build, else a pinned static build downloaded as a separate executable with its licence notices. |
| Versions       | The engine is versioned separately from the schema; M1 ships as engine `0.1.0`. Skills declare an engine range such as `^0.1`.                                                                                                                                                                           |
| Website        | Next.js (MIT) site in `website/`, deployed on Vercel at vyera.dev (domain to be registered).                                                                                                                                                                                                             |
| Open           | How whisper.cpp reaches users (pinned binaries vs build). Legal review of RVM by download, Chrome for Testing terms and a GPL ffmpeg run as a separate process, before M1 ships publicly.                                                                                                                |

## 17. Risks and mitigations

- **Skill polish is the long tail.** Ship fewer, better skills; make themes trivial to author.
- **Cross-platform performance.** M0 targets, fallback models, proxy mode, clear minimum spec.
- **First-run friction.** Standalone binary, on-demand models, `doctor`, clean-machine CI.
- **Asset licensing.** OFL/CC0/permissive only; per-asset metadata; CI check.
- **Malicious skills.** Sandbox and permission model (§9); pinned installs.
- **Style learning and likeness.** User-supplied references only; no scraping; no named-creator
  presets; output is a theme the user owns.
- **Branding and IP.** All names, copy, assets and visuals are original. Do not reuse other
  products' skill names, slogans or trade dress.
- **Agent differences.** MCP is primary; `vyera_make` gives weaker agents a good default; recipes
  are plain Markdown any agent can read.

## 18. Success criteria

- Zero to a finished short in under 15 minutes on a clean machine, including first-run downloads.
- A new theme takes one file; a new skill takes one folder; neither touches core.
- Restyling an existing edit takes no re-analysis.
- Edits are byte-reproducible from the project folder and `analysis.lock.json`.
- Nothing leaves the machine during an edit.

## 19. Glossary

| Term               | Meaning                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------- |
| **Skill**          | A folder with a recipe (SKILL.md), templates, themes and assets that defines a style of edit. |
| **Recipe**         | The SKILL.md (and optional recipe.json) instructions the agent follows.                       |
| **Theme**          | Data-only look (palette, type, motion, sound) that can extend another theme.                  |
| **Brand kit**      | User-level overrides applied across all skills.                                               |
| **Analysis**       | Cached facts derived from source media (words, silence, matte, …).                            |
| **Analyser**       | A module that produces one analysis kind.                                                     |
| **Decisions**      | Theme-independent edit choices: cuts, emphasis, cues, camera events.                          |
| **Look**           | The skill + theme + overrides applied to decisions.                                           |
| **Layer**          | A renderable element on the timeline; `template` layers use skill components.                 |
| **Project folder** | `*.vyera/` directory holding project.json, revisions and renders.                             |
| **Revision**       | A numbered snapshot created by each validated update.                                         |
| **Contact sheet**  | One image of several timestamped frames used for visual self-check.                           |
| **Proxy**          | A fast, low-resolution render for review.                                                     |
| **Timebase**       | The project's rational frame rate; all project times are integer frames on it.                |

## 20. Instructions for implementation

1. Monorepo per §16; README with the §5.2 quick start. ✅ (scaffold)
2. Milestone 0 first; record results against the §14 targets in `docs/spikes/` and update §16.
   ✅ (recorded on an Apple M2; M1 Air and 4-core Windows runs deferred until before release)
3. Write `packages/schema` before engine modules; it is the contract.
   ✅ (schema 0.2: project, revisions, analysis lock, skill manifest, theme; JSON Schema in
   `packages/schema/json/`)
4. Keep MCP and CLI thin; all logic in `packages/core`.
5. Build `base` + `backdrop` end to end before any other skill; then extract the authoring guide.
6. Golden tests and `vyera doctor --json` in CI early.
7. Record licence metadata for every asset as it is added.
8. Ship the website stage for each milestone with that milestone (§14, website track).
