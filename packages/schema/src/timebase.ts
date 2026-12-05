import { z } from "zod";

/**
 * Timebase types (spec §6.4).
 *
 * - The project timebase is a rational frame rate, e.g. `[30, 1]` or `[30000, 1001]`.
 * - Every time stored in `project.json` is an integer frame. Integer frames are what make
 *   repeated cuts drift-free: there is no floating-point accumulation anywhere in the edit.
 * - Cuts are expressed as **keep ranges** on the normalised source, in source frames,
 *   half-open: `{ from: 12, to: 204 }` keeps source frames 12…203.
 * - Words in analysis stay in integer milliseconds of source time; the engine maps them
 *   through the keep ranges onto the edited timeline.
 */

const positiveInt = z.number().int().positive();

/** A rational frame rate `[numerator, denominator]`, e.g. `[30000, 1001]` for 29.97 fps. */
export const Fps = z.tuple([positiveInt, positiveInt]);
export type Fps = z.infer<typeof Fps>;

export const Timebase = z.object({ fps: Fps });
export type Timebase = z.infer<typeof Timebase>;

/** A frame index. Non-negative integer. */
export const Frame = z.number().int().nonnegative();
export type Frame = z.infer<typeof Frame>;

/** One keep range on the normalised source, in source frames, half-open `[from, to)`. */
export const KeepRange = z
  .object({ from: Frame, to: Frame })
  .refine((r) => r.to > r.from, { message: "a keep range must contain at least one frame" });
export type KeepRange = z.infer<typeof KeepRange>;

/**
 * The cut list: keep ranges, sorted by `from`, non-overlapping. Adjacent ranges are allowed
 * on input; the engine merges them when it normalises.
 */
export const Cuts = z.array(KeepRange).superRefine((ranges, ctx) => {
  for (let i = 1; i < ranges.length; i++) {
    const prev = ranges[i - 1];
    const cur = ranges[i];
    if (prev && cur && cur.from < prev.to) {
      ctx.addIssue({
        code: "custom",
        path: [i],
        message: `keep range ${i} starts at ${cur.from}, before range ${i - 1} ends at ${prev.to}`,
      });
    }
  }
});
export type Cuts = z.infer<typeof Cuts>;

/** One transcribed word, in integer milliseconds of source time, half-open `[start, end)`. */
export const Word = z
  .object({
    text: z.string(),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    confidence: z.number().min(0).max(1).optional(),
  })
  .refine((w) => w.end >= w.start, { message: "a word cannot end before it starts" });
export type Word = z.infer<typeof Word>;
