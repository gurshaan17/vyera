import { z } from "zod";
import { AnalyserName, AnalyserRef, JsonValue, SemVer, Sha256 } from "./common.js";
import { Project } from "./project.js";

/**
 * Revisions and the analysis lock (spec §6.5).
 *
 *   take1.vyera/revisions/0001.json   full snapshot + the patch that produced it + a message
 *   take1.vyera/analysis.lock.json    analyser versions and cache keys used, for reproducibility
 */

/** An RFC 6901 JSON Pointer: `""` (the whole document) or `/a/b/0`, with `~0` and `~1` escapes. */
export const JsonPointer = z
  .string()
  .regex(/^(\/([^~/]|~[01])*)*$/, "expected a JSON Pointer such as /layers/0/props/text");
export type JsonPointer = z.infer<typeof JsonPointer>;

/** A pointer into the document, never the document itself. */
const member = JsonPointer.refine((p) => p !== "", "cannot target the whole project");

/** One RFC 6902 JSON Patch operation. */
export const PatchOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), path: member, value: JsonValue }),
  z.object({ op: z.literal("remove"), path: member }),
  z.object({ op: z.literal("replace"), path: member, value: JsonValue }),
  z.object({ op: z.literal("move"), from: member, path: member }),
  z.object({ op: z.literal("copy"), from: member, path: member }),
  z.object({ op: z.literal("test"), path: JsonPointer, value: JsonValue }),
]);
export type PatchOp = z.infer<typeof PatchOp>;

export const Patch = z.array(PatchOp);
export type Patch = z.infer<typeof Patch>;

/** Who asked for a change. */
export const Author = z.enum(["user", "agent", "skill", "engine"]);
export type Author = z.infer<typeof Author>;

export const Revision = z.object({
  vyera: z.string().regex(/^\d+\.\d+$/),
  /** 1-based and gapless; revision 1 creates the project and has an empty patch. */
  number: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
  author: Author,
  /** What changed, in words, e.g. "make STOP orange". */
  message: z.string().min(1).max(500),
  /** The patch applied to the previous revision's snapshot. */
  patch: Patch,
  /** The full project after the patch, so any revision restores without replaying history. */
  snapshot: Project,
});
export type Revision = z.infer<typeof Revision>;

/** `revisions/0001.json` style file name for a revision number. */
export function revisionFileName(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`invalid revision number ${n}`);
  return `${String(n).padStart(4, "0")}.json`;
}

export const LockedAnalysis = z.object({
  ref: AnalyserRef,
  /** Content-addressed cache key: hash of source + analyser version + settings. */
  cacheKey: Sha256,
  /** The model file the analyser used, if any. */
  model: z
    .object({ name: z.string().min(1), sha256: Sha256, license: z.string().min(1) })
    .optional(),
});
export type LockedAnalysis = z.infer<typeof LockedAnalysis>;

export const AnalysisLock = z.object({
  vyera: z.string().regex(/^\d+\.\d+$/),
  engine: SemVer,
  source: Sha256,
  analysers: z.partialRecord(AnalyserName, LockedAnalysis),
});
export type AnalysisLock = z.infer<typeof AnalysisLock>;
