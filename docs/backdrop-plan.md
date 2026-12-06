# Backdrop: improvement plan and roadmap

Status: draft · 2026-12-07 · applies to `skills/backdrop` v0.1.0 (PR #15)

The first backdrop edit works end to end: cuts, one word behind the speaker, captions, a push-in. Side by side with three hand-finished reference edits (a pair each: raw clip and finished edit), it reads as a template. The references read as *edited*. This document records what those edits do, measured from the files, where backdrop falls short, and the work to close the gap.

The goal is the craft, not the look. Backdrop keeps its own type, colour, sounds and name. We copy nothing: no fonts, sounds, layouts or wording from the reference product.

---

## 1. What the references do

The three pairs are in `playground/` (gitignored):

| | Pair A | Pair B | Pair C |
|---|---|---|---|
| Files | `before-billboard` / `after-billboard` | `b3-before` / `b3-after` | `b12-before` / `b12-after` |
| Talk | product pitch, Q→A | "thought of the day", list + twist | firm intro, list + values |
| Length | 15.0 → 12.0 s | 15.0 → 13.6 s | 17.0 → 15.0 s (tail dropped) |
| Loudness, before → after (LUFS / LRA) | −16.3 / 5.0 → −13.8 / 2.4 | −16.6 / 3.3 → −14.2 / 2.6 | −14.3 / 3.6 → −13.9 / 3.7 |

### 1.1 Text is the caption

None of the three has separate captions *and* a backdrop word. There's one text system:

- **Lead-in line.** The words before the key word, small (about 3% of frame height), white, built word by word as spoken. Upcoming words are dimmed: "your", "don't have a", "to us are", "it's a big".
- **Key word.** The word the phrase lands on, huge, set directly under its lead-in, lower case, in a heavy grotesque: "Thursday", "thought", "potential", "strong", "finish", "problems", "price", "risk", "investment", "clients", "honesty".
- **Two slots.** The **top slot** sits behind the head, cut by the matte. The **bottom slot** sits in front of the body, smaller, over the chest. B uses it for "day", "problem"; C for "involved", "forefront", "trust". A phrase that ends twice ("problems … *involved*", "honesty and *trust*") uses both.
- **Long words fit, never shrink to nothing.** "follow-through", "investment" and "forefront" fill the width at a smaller size. The cap height of a key word ranges from about 10% to 14% of frame height.
- **Density.** About one key word every 1–1.5 s. Between them come short stretches with only the lead-in line, or no text at all.

### 1.2 Colour comes from the scene

- B: warm gold metallic, a vertical gradient with a soft glow, matched to the orange practicals behind him.
- C: amber/orange, matched to the bulb and wall light. Tinted, not white.
- A: lime, matched to the cap and plants.
- In every pair the text colour is a highlight colour already in the frame. So it never clashes, and it never looks pasted on.

### 1.3 Motion

- **Entrance:** the key word arrives with a horizontal motion blur / smear about 3–5 frames long ("Thursday", "problems", "risk"), then a short glow settles. Some words rise in with letters filling (A).
- **Exit:** a quick blur out, or a hard cut on the next phrase. No slow fades.
- **Lead-in line:** words snap in on their own start time, with no easing.
- **Camera:**
  - Framing changes per *section*, not per word: wide for set-up, tight for the point ("risk", "clients"; the "strong" list in B is wider again).
  - C's source already alternates two framings; the edit adds its own punch-ins on top of those.
  - Zooms are cuts between framings, sometimes with a short push. No constant slow drift.

### 1.4 Structure: lists and turns

This is the biggest difference from what we do. The edits follow what the speaker is *saying*:

- **Lists become a checklist card stack.** When the speaker enumerates, small pill-shaped rows stack up in the lower third, one per item, each with an icon, as each item is spoken:
  - B: "start strong ✓", "get excited ✓", "talk about it ✓". Then the twist, "but then you don't **finish**", gets a different, unticked icon.
  - C: "price ✗", "planning ✗", "timescales ✗". These are the *problems*, so they get a cross.

  The icon carries the meaning (good vs bad). The stack stays until the list is done.
- **Turns get a transition.** At the point where the talk turns (question → answer, problem → solution, "but…"), there is a whip: a full-frame horizontal motion blur over 3–6 frames, often into a new framing.
  - A: "this?" → "Products".
  - B: "follow-through problem" → "You start strong".
  - C: "…but in time" → "Supporting clients".

  Each edit has one whip, two at most.
- **The hook is staged.** The opening word gets the biggest treatment and a sound build ("It's **Thursday**", "The top three **problems**", "Can I be honest?").
- **The ending lands.** The last key word ("finish", "trust", "Love that") gets a pause before it, a drop in the music and a hit on the word.

### 1.5 Sound design

Measured from spectrograms and band energy, in 0.1 s steps:

- **Intro riser, 0–0.9 s, in all three:** a rising swept tone (visible as diagonal lines from 2 to 12 kHz) plus a tick roll, under the first line.
- **Ticks on reveals:** short broadband clicks line up with key-word entrances and checklist rows (the vertical lines in the spectrogram).
- **Shimmer under a list:**
  - B has a sustained high pad at about 7.5 and 12 kHz for exactly the checklist stretch (8.6–10.9 s).
  - The high band sits at +25…+37 dB there, against −5 dB in the raw clip.
- **Music bed:** under everything, ducked well below the voice. The edits end 0.9–1.4 LU louder, with a smaller LRA, so the mix is compressed and steady.
- **Drops and slams.** The bed's low end goes almost to silence just before a turn or the ending, then comes back hard on the next word. Examples:

  | Pair | Low band falls (30–90 Hz) | Returns on |
  |---|---|---|
  | B | to ≤ 10 dB at 1.3–1.8 s, after "Thursday" | the next line |
  | B | at 5.9–6.0 s, before the whip | +55 dB at 6.5 s |
  | B | at 11.9–12.2 s, before "finish" | +54 dB at 12.5 s |
  | A | at 7.4–8.3 s | 8.5 s |
  | C | at 6.5 and 9.6–9.7 s, before the whip | 9.8 s |

  The silence makes the next line hit.
- **Whoosh** on every whip.

### 1.6 Pacing

- **Pauses are trimmed, not removed.**
  - B: "problem." → "You" goes from 0.82 s to 0.68 s.
  - A: gaps shrink about 30%.
  - C barely changes inside the speech, and gets shorter by ending earlier, on a strong word ("trust.").
- **They keep breath.** A pause before the final word is kept, or even lengthened, because it sets up the ending.
- **Ending choice is editorial.** C drops the trailing clause after "trust." The cut ends on the strongest word, not on the last word spoken.

### 1.7 Picture

- **Grade:** darker and more contrasty than the source, with warm highlights and crushed blacks. Skin is kept.
- **Upscale:** B is delivered at 540×960 from a 360×640 source. The picture is sharpened but not invented.
- **Faint texture:** a dot grid or grain in the background, behind the subject (A, and B around the key words). It's barely visible, and it adds depth.

---

## 2. Gap: what backdrop does today

| Area | References | Backdrop v0.1.0 |
|---|---|---|
| Text system | lead-in line + key word, one system | separate captions **and** a word layer |
| Key word | lower case, set under its lead-in, 1–1.5 s apart | upper-case Anton, centred at y 0.17, ≥ 2 s apart, held 1.5 s |
| Slots | top (behind) + bottom (in front) | top only |
| Colour | sampled from the scene's highlights | fixed white / orange theme |
| Entrance / exit | motion-blur smear + glow; quick blur out | scale 1.18→1, 6-frame fade |
| Lists | checklist stack with meaning icons | nothing |
| Turns | one whip transition + framing change | nothing |
| Camera | framing per section (wide/tight cuts) | a 1.1 push-in on every 3rd word |
| Music | ducked bed with drops before turns and the ending | none |
| SFX | riser, ticks, shimmer, whoosh, hits | none |
| Pacing | trim pauses ~20–30%, keep set-up pauses, choose the ending | cut every pause > 400 ms to lead/tail, end on the last word |
| Picture | grade, texture, sharpen | none |
| Word choice | the word each phrase *lands on*, chosen for meaning | scored by length / position / capitals; makes misheard names into key words |

The biggest gaps aren't rendering problems. Backdrop doesn't know the **structure** of the talk (phrases, lists, turns, ending), and it has **no sound**. Fix those two and the existing renderer can already do most of the rest.

---

## 3. Workstreams

### W1. Phrase model: the shared base

Everything else hangs off a structure of the talk, worked out once per edit and stored in the project so agents can read and override it:

```
phrases: [{ words: [from, to], key: wordIndex | null, slot: "top" | "bottom", role: "hook" | "point" | "list-item" | "turn" | "ending" | null }]
sections: [{ from, to, framing: "wide" | "tight" }]
lists: [{ items: [{ words: [from, to], label, icon: "check" | "cross" | "dot" }], twist?: wordIndex }]
```

- Split phrases at punctuation and pauses. Re-punctuate whisper output where it runs on.
- Pick the key word per phrase:
  - Prefer the last content word.
  - Prefer nouns and numbers over verbs.
  - Never pick a word with low confidence or a likely misheard name; flag it instead.
- **The agent is the editor.** The heuristic gives a first draft. The vyera_make result and SKILL.md tell the agent to read the transcript and fix phrases, keys, lists and turns before rendering. These are real language decisions, and the model is far better at them than heuristics.
- Lists, turns and roles also come from the agent, with simple detectors as the fallback:
  - Lists: "first/second", runs of commas, "three things".
  - Turns: "but", "so", "instead", "here's", question marks.
- Schema: `decisions.phrases`, `decisions.structure`. This needs a spec change in §5.

### W2. Typography: the phrase lockup

Replace the separate captions and word layer with a single `backdrop/phrase` template:

- **Lead-in:** small, word by word, with dimmed upcoming words.
- **Key word:** large, set directly under the lead-in. Size is fitted with `Vyera.measure` between a minimum and a maximum cap height (8–14% of frame height), so long words shrink but never vanish.
- **Slots:**
  - top: behind the subject, over the head;
  - bottom: in front of the subject, over the chest, at about 0.6× size.

  Collision checks use the matte's bounding box (from the `matte` analysis) to keep the word off the face.
- **Case and font:**
  - Lower case by default.
  - Our own heavy grotesque, OFL: shortlist Archivo Black (already bundled), Inter Tight Black, Bricolage Grotesque ExtraBold.
  - Keep Anton as an alternative theme.
- **Phrases without a key word** show only the lead-in line, so text is on screen for most of the talk, not just for key words.

### W3. Colour from the scene

- A `palette` analyser: per section, sample the brightest saturated highlights outside the matte (k-means on the plate), and pick the hue with enough contrast against the area behind the top slot.
- The theme's palette becomes `word: "auto"`, with fixed colours as a fallback.
- A metallic/gradient fill option: a vertical two-stop gradient plus a soft outer glow in a darker shade of the same hue. This is a theme setting, not a fixed look.

### W4. Motion language

Motion is built from frames in the page runtime:

- **Smear in:** 4 frames of horizontal motion blur (canvas-rendered streak copies), then settle, with a short glow pulse.
- **Blur out:** 3 frames; or a hard cut when the next phrase starts within 4 frames.
- **Lead-in words:** snap on their start frame.
- **Checklist rows:** slide up 6 px plus a fade over 4 frames; the icon pops 2 frames later.

All of these are theme `motion` settings, so other themes can choose differently.

### W5. Lists: the checklist card

- A new template, `backdrop/checklist`, driven by `decisions.structure.lists`.
- Pill rows in the lower third, stacked one per item, each with an icon (check / cross / dot), in the scene accent colour.
- The stack holds until the list ends, or until its twist. The twist word gets the opposite icon and the top-slot key word.
- At most 4 rows; longer lists show the latest 4.

### W6. Turns and framing

- **Whip transition:** an engine-level transition at a cut, 4–6 frames, that blurs the outgoing and incoming frames horizontally and offsets them (ffmpeg `gblur`/`tmix` over a crossfade window in the composite graph). Placed on structure turns, at most 2 per edit.
- **Framing per section:** two framings, wide (1.0) and tight (1.25–1.4 crop on the face, from the matte's head box).
  - Switch framing at section boundaries and on turns, with a hard cut.
  - Add an optional slow push inside long sections.
  - This replaces "push-in on every 3rd word".
- **Source multi-cam:** when the source already changes framing (scene detection), use those changes as section boundaries rather than fighting them.

### W7. Sound design and music

This workstream has the most impact per hour. It needs a sound layer in the mix (spec §6.5 audio) and a bundled sound pack.

- **SFX we make ourselves:**
  - Synthesise every sound offline with a small, reproducible generator script (ffmpeg `aevalsrc` / sox, or a tiny DSP script) and commit the results as CC0 assets. Sounds: riser, tick, tick roll, whoosh, low hit, shimmer pad, list pop.
  - No licensing questions, and we own the sound.
- **Placement:**
  - Placement rules live in the recipe (`sound: {...}`), not hard-coded:
    - riser + tick roll under the hook;
    - tick on each key word (quiet, not on every one);
    - pop per checklist row and shimmer under the list;
    - whoosh on each whip;
    - low hit on the last key word.
  - Timed to the word's start frame, minus each sound's own pre-roll.
- **Music bed:**
  - The user's track (`--music path`), or one of a few bundled beds that are safe to license. The mix's sidechain duck already exists in `audio/mix.ts`.
  - **Drop and slam:** before turns and the ending, pull the bed (low-pass + gain) for 0.4–0.8 s, then bring it back full on the next word, together with a hit.
  - Beat-snap optional: nudge drops and hits to the nearest beat if the bed has a clear tempo.
- **Mix target:** −14 LUFS, LRA ≤ 3, voice always ≥ 9 dB over the bed. Check it in the final render and report it as an issue if missed.
- **Decision needed:** where music comes from. Recommendation: synthesise the SFX, take the user's own music, and ship 2–3 beds we can license safely.

### W8. Pacing

- Trim pauses proportionally (to about 70%, min 120 ms) instead of cutting everything over 400 ms down to lead/tail.
- Keep set-up pauses whole: the pause before a turn, and the pause before the ending.
- **Ending:**
  - Offer "end on the strongest final word" as the default.
  - Let the agent pick: drop a trailing clause after the last strong word ("…trust." rather than "…trust to ensure that…").
  - Never cut mid-sentence without the agent's say-so.
- Target length: about 80–90% of the source.

### W9. Picture

- A theme-driven `grade`: a contrast curve, warmth in the highlights, slight black crush. It's an ffmpeg `curves` / `eq` / `colorbalance` chain on the plate only, so text stays true.
- Sharpen on upscale (`unsharp`, gentle) when the source is under the output size.
- Optional background texture (a dot grid or fine grain) in the background pass, behind the subject, at about 4–6% opacity.

### W10. Taste checks: automatic QA

These make "tasteful" something we can test. Each is an issue on the contact sheet that the agent sees and fixes:

- key word overlaps the face (matte head box);
- text contrast below 3:1 against what's behind it;
- two key words closer than 0.8 s, or more than 3 s with no text at all;
- key word with confidence < 0.6 (likely misheard);
- more than 2 whips; a whip not on a turn;
- loudness / LRA off target; music above the voice;
- an edit that ends on a weak word (a stopword, or a clause cut mid-way).

### W11. Agent guidance

- Rewrite `skills/backdrop/SKILL.md` as an editor's brief, in our own words:
  - the phrase lockup;
  - what makes a good key word;
  - how to mark lists and turns;
  - where sound goes;
  - how to choose the ending.

  Include worked examples using our own test clips.
- `vyera_make` returns the structure draft and asks the agent to review it (via `vyera_transcript`, then `vyera_update`) before the proxy render.
- Also reword the backdrop manifest description and SPEC §7 example, which currently sit too close to the reference product's tagline. *(Decision needed: wording.)*

---

## 4. Roadmap

Each phase ends with a render of all three raw clips, compared side by side with the references. A phase is done only when that comparison looks better, not when the code merges.

| Phase | Scope | Workstreams | Size |
|---|---|---|---|
| **0. Baseline** | Render the three raw reference clips with today's backdrop; store contact sheets + loudness as the "before" for every later phase. Reword the manifest description. | — | ½ day |
| **1. Sound** | Sound layer in the mix; synthesised SFX pack (CC0); recipe `sound` rules (hook riser, key-word ticks, final hit); `--music` with ducking; mix target + loudness check. | W7 (minus drops), W10 (audio checks) | 3–4 days |
| **2. Phrase lockup** | `decisions.phrases`; phrase splitting + key-word choice; `backdrop/phrase` template replacing captions + word; two slots with face-avoid; lower-case grotesque; smear-in / blur-out motion. | W1 (phrases), W2, W4 | 5–7 days |
| **3. Structure** | `decisions.structure` (lists, turns, roles, sections); agent-first with fallback detectors; checklist card; drop-and-slam on turns and the ending; proportional pause trim + kept set-up pauses + ending choice. | W1 (structure), W5, W7 (drops), W8 | 5–7 days |
| **4. Camera and transitions** | Section framing (wide / tight from the head box); whip transition in the composite graph; respect source framing changes. | W6 | 4–5 days |
| **5. Look** | Scene-sampled palette + gradient/glow fill; grade; upscale sharpen; background texture. | W3, W9 | 3–4 days |
| **6. Taste loop** | All QA checks as contact-sheet issues; SKILL.md rewrite with worked examples; tune defaults against the three references + 3 new clips; bump backdrop to 0.2.0. | W10, W11 | 3–4 days |

Total: about 4–6 weeks of focused work.

Order rationale:

- **Sound first.** It's the cheapest big win; today's output is silent apart from the voice.
- **Lockup and structure next.** That's where the "edited by a person" feel comes from.
- **Camera, look and QA** polish what is there.

Each phase is one branch and one PR. Phase 1 stands alone, so it can ship before Phase 2 starts.

### Decisions needed from you

1. **Music source:** your own tracks only, bundled beds we license, or both. The recommendation is both, with SFX synthesised in-house.
2. **Backdrop's description:** new wording for the manifest and SPEC §7.
3. **Default font:** pick from the shortlist in W2, or keep Anton as the default.
4. **Lists and turns:** should the agent be *required* to confirm the structure before the first render, or only asked to review it? The recommendation is to ask; the fallbacks ship a reasonable draft.

### Measuring "done"

For each reference clip, our edit should match the finished one on these:

- loudness within ±1 LU and LRA ≤ 3;
- key-word cadence of 1–1.5 s;
- at least one structural element (a list or a turn) handled;
- sound on the hook and the ending;
- no QA issues.

Then a blind A/B side by side, where you judge.
