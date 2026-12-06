# base

The foundation every other skill extends: clean cuts, readable word-timed captions, and audio
normalised to the platform's loudness. On its own it makes a plain, well-paced talking-head edit.

Themes: `base/clean` (white captions with a black edge; the spoken word lights up yellow).

## Recipe

1. **Cuts: remove dead air, keep the breath.** `decisions.cuts` is a list of keep ranges on the
   source, in source frames, half-open and in order: `[{ "from": 0, "to": 182 }, …]`. An empty
   list keeps the whole clip.
   - Cut pauses longer than ~0.4 s down to ~0.15 s; keep a short pause where a thought ends.
   - Cut filler words ("um", "uh", "like" as filler) and false starts; when a sentence is said
     twice, keep the last take.
   - Never cut inside a word. Start each kept range on a word's first frame and end it a few
     frames after the last word, so speech never sounds clipped.
   - Trim silence at the very start and end: the first word starts within ~0.2 s.

2. **Captions** are on by default (`decisions.captions`: `enabled`, `maxWordsPerLine`, 3 by
   default). Keep 2–4 words per line. Fix misheard words with `decisions.wordFixes`
   (`{ "misheard": "intended" }`), especially names and brands.

3. **Loudness** follows the output platform; nothing to do.

4. **Check on the contact sheet**: captions are readable, sit clear of the platform UI (bottom
   ~20%), and no line is cut mid-phrase in a confusing way.
