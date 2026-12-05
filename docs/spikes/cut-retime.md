# Spike: cut + re-time

**Target (SPEC §14):** zero caption drift after 20 random cuts (property test).
**Result: pass.**

## What was built

This spike went straight into the real packages instead of `spikes/`, because it is pure logic
and it is the first piece of the contract:

- `packages/schema/src/timebase.ts`: `Fps` (rational), `Frame`, `KeepRange`, `Cuts`, `Word`.
- `packages/core/src/timeline/index.ts`: integer frame conversion, `CutMap` (source ↔ timeline
  lookups in O(log n)), `removeTimelineSpan` (one user cut), `retimeWords`.
- `packages/core/src/timeline/timeline.test.ts`: unit tests plus the property test.

## Model

- Cuts are **keep ranges** in source frames, half-open `[from, to)`, sorted and merged.
- Words stay in integer milliseconds of source time. A word occupies source frames from
  `floor(start·num / 1000·den)` to `ceil(end·num / 1000·den)`, and always at least one frame.
- Whatever survives of a contiguous source span is contiguous on the timeline, so a retimed word
  is always a single span. A word that a cut runs through is shortened and flagged `clipped`.
- No floating-point value is ever stored. Seconds exist only at the CLI/MCP boundary.

## Test

For each of 30, 25, 60, 24000/1001 and 30000/1001 fps, fast-check generates a 30-second
transcript (5–80 words) and 20 random cuts. After **every** cut, the implementation is compared
with an oracle: a plain boolean per source frame, where a frame's timeline position is the count
of kept frames before it. The test asserts that:

1. the timeline duration matches the oracle;
2. every surviving word's timeline span matches the oracle exactly (zero drift), and words that
   were fully cut are dropped;
3. words no cut touched keep their exact frame length;
4. word order is preserved.

60 runs × 5 rates × 20 cuts = 6,000 checked edit states, in under 1 s. A source → timeline →
source round-trip property covers the lookups.

The test was checked by mutation: an off-by-one in `mapSourceSpan` fails 6 of 10 tests on the
first generated case.

## Decision

Adopt the model as written. This is the timeline module for Milestone 1.
