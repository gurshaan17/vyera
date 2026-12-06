/**
 * Can a skill run on this machine, and if not, why (spec §6.3)? A skill needs every analyser
 * it declares to exist in this engine, and each analyser needs its tools. Models that are
 * fetched on first use are not blockers, only noted.
 */
import type { AnalyserName, InputKind } from "@vyera/schema";
import { ANALYSERS, plan, type Registry } from "../analysis/planner.js";
import { WHISPER_MODEL } from "../analysis/words.js";
import { findTool, type ToolName } from "../runtime/index.js";
import { hasModel } from "../runtime/models.js";
import type { Skill } from "./load.js";

export interface Readiness {
  runnable: boolean;
  /** What stops it running. */
  missing: string[];
  /** Worth knowing, not blocking (e.g. a model downloaded on first use). */
  notes: string[];
}

const TOOLS: Partial<Record<AnalyserName, ToolName[]>> = {
  probe: ["ffprobe"],
  normalise: ["ffmpeg", "ffprobe"],
  silence: ["ffmpeg"],
  words: ["ffmpeg", "whisper"],
};

function toolAvailable(name: ToolName): boolean {
  try {
    findTool(name);
    return true;
  } catch {
    return false;
  }
}

export async function skillReadiness(
  skill: Skill,
  registry: Registry = ANALYSERS,
): Promise<Readiness> {
  const missing: string[] = [];
  const notes: string[] = [];
  const unavailable = skill.manifest.needs.filter((n) => !registry.has(n));
  for (const n of unavailable)
    missing.push(`the "${n}" analyser is not available in this engine yet`);

  const runnableNeeds = skill.manifest.needs.filter((n) => registry.has(n));
  const analysers = plan(runnableNeeds, registry).map((a) => a.name);
  const tools = new Set(analysers.flatMap((a) => TOOLS[a] ?? []));
  for (const t of tools) if (!toolAvailable(t)) missing.push(`${t} is not installed`);

  if (analysers.includes("words") && !(await hasModel(WHISPER_MODEL))) {
    const mb = Math.round(WHISPER_MODEL.size / 1e6);
    notes.push(
      `downloads the ${WHISPER_MODEL.id} model (${mb} MB, ${WHISPER_MODEL.license}) on first use`,
    );
  }
  return { runnable: missing.length === 0, missing, notes };
}

/** Does the skill accept this kind of footage? */
export function acceptsInput(skill: Skill, kind: InputKind): boolean {
  return skill.manifest.inputs.includes(kind);
}
