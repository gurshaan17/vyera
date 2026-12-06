# backdrop

One oversized word appears **behind** the speaker on each key phrase: the room, then the word,
then the speaker cut out in front of it. Under it run tight word-timed captions. Built on
`base` (cuts, captions, loudness), and needs the `matte` analysis to put the word behind the
speaker.

Themes: `backdrop/ink` (white word, warm orange spoken word in the captions).

## Recipe

Follow `base` for cuts and captions first, then:

1. **The word layer.** The project needs one layer that draws the word:

   ```json
   { "id": "backdrop-word", "type": "template", "component": "backdrop/word",
     "behindSubject": true, "origin": "skill", "props": {} }
   ```

   It shows the latest emphasised word until the next one, or 1.5 s after it is spoken.
   Do not add a layer per word.

2. **Emphasis: the words that carry the meaning.** Set `decisions.emphasis` to
   `[{ "word": <index>, "strength": 1 }]`, using the transcript's word indices.
   - One word per phrase or sentence, at most one every ~2 seconds. Fewer is better than more.
   - Pick nouns and verbs that carry the point: places, people, the thing that changes, the
     result ("Chicago", "family", "career", "change"). Never pick filler words ("the", "really",
     "just") or words that were cut.
   - Shorter words read best; a word over ~10 letters gets small.
   - The first emphasis lands in the first 2 seconds: it is the hook.

3. **Camera: a push-in on the biggest moments.** Add `push-in` (amount 1.08–1.15) on one or two
   emphasised words and a `punch-in` (1.15) on the last line's key word, if it ends on one. At
   most one move every 3 seconds; never move on every emphasis.

4. **Placement.** The word sits in the headroom by default (`props.y` 0.17, the vertical centre
   as a fraction of the frame height), so the top of the head overlaps it. If the contact sheet
   shows the word almost fully hidden by the head, move it up (0.12–0.15).
   If the clip has a lot of headroom, move it down (0.2–0.26) so the head still overlaps it.

5. **Check on the contact sheet**, with frames just after emphasised words are spoken:
   - the word is readable: at least half of each letter shows around the head;
   - the word is behind the speaker, not over the face;
   - captions do not overlap the word;
   - nothing important sits in the platform's UI zones (bottom ~20%, right edge).

## Notes

- Without a matte the engine draws the word **in front of** the speaker and reports an issue;
  analyse `matte` first.
- The word follows emphasis, so changing which words are emphasised is all an edit needs; the
  layer stays the same. Restyling (another theme) keeps the decisions.
