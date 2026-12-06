import { ChromeNotFoundError, findChrome, HEADLESS_SHELL } from "../runtime/chrome.js";
import { findTool, type ToolName, ToolNotFoundError } from "../runtime/index.js";
import { skillReadiness } from "../skills/readiness.js";
import {
  discoverSkills,
  type SkillProblem,
  type SkillRoot,
  type SkillSource,
} from "../skills/registry.js";
import { ENGINE_VERSION, SCHEMA_VERSION } from "../version.js";

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export interface DoctorSkill {
  name: string;
  version: string;
  source: SkillSource;
  runnable: boolean;
  missing: string[];
  notes: string[];
}

export interface DoctorReport {
  engine: string;
  schema: string;
  platform: string;
  arch: string;
  ok: boolean;
  checks: DoctorCheck[];
  skills: DoctorSkill[];
  /** Skill folders that failed validation, with why. */
  skillProblems: SkillProblem[];
}

const MIN_NODE_MAJOR = 20;

function checkNode(): DoctorCheck {
  const major = Number(process.versions.node.split(".")[0]);
  return major >= MIN_NODE_MAJOR
    ? { id: "node", status: "ok", detail: `Node ${process.versions.node}` }
    : {
        id: "node",
        status: "fail",
        detail: `Node ${process.versions.node} is older than ${MIN_NODE_MAJOR}`,
        fix: `Install Node ${MIN_NODE_MAJOR} or newer.`,
      };
}

/** Optional tools only limit which skills can run, so they warn rather than fail. */
function checkTool(name: ToolName, required = true): DoctorCheck {
  try {
    const tool = findTool(name);
    return { id: name, status: "ok", detail: `${tool.version} (${tool.path})` };
  } catch (e) {
    if (!(e instanceof ToolNotFoundError)) throw e;
    return {
      id: name,
      status: required ? "fail" : "warn",
      detail: required
        ? `${name} not found`
        : `${name} not found; skills that need transcripts cannot run`,
      fix: e.message.slice(e.message.indexOf(")") + 2),
    };
  }
}

/** Rendering needs a browser; without one, analysis and editing still work. */
function checkChrome(): DoctorCheck {
  try {
    const chrome = findChrome();
    const what = chrome.kind === "headless-shell" ? "chrome-headless-shell" : "Chrome";
    return { id: "chrome", status: "ok", detail: `${what} (${chrome.path})` };
  } catch (e) {
    if (!(e instanceof ChromeNotFoundError)) throw e;
    return {
      id: "chrome",
      status: "warn",
      detail:
        process.env.VYERA_OFFLINE === "1"
          ? "no Chrome or Chromium found, and VYERA_OFFLINE=1 forbids downloading one; nothing can be rendered"
          : `no Chrome or Chromium found; the first render downloads chrome-headless-shell ${HEADLESS_SHELL.version} (about 100 MB)`,
      fix: "Install Google Chrome, or set VYERA_CHROME to a Chrome, Chromium or chrome-headless-shell executable.",
    };
  }
}

/**
 * Environment health report (spec §6.8): tools, and which installed skills can run here and
 * why not. Every check is local; nothing touches the network.
 */
export async function doctor(opts: { skillRoots?: SkillRoot[] } = {}): Promise<DoctorReport> {
  const checks = [
    checkNode(),
    checkTool("ffmpeg"),
    checkTool("ffprobe"),
    checkTool("whisper", false),
    checkChrome(),
  ];
  const registry = await discoverSkills(opts.skillRoots);
  const skills: DoctorSkill[] = [];
  for (const s of registry.list()) {
    const r = await skillReadiness(s);
    skills.push({ name: s.manifest.name, version: s.manifest.version, source: s.source, ...r });
  }
  const blocked = skills.filter((s) => !s.runnable).length + registry.problems.length;
  checks.push(
    blocked === 0
      ? { id: "skills", status: "ok", detail: `${skills.length} installed, all runnable` }
      : {
          id: "skills",
          status: "warn",
          detail: `${skills.length - skills.filter((s) => !s.runnable).length} of ${skills.length + registry.problems.length} runnable`,
          fix: "See the skills section for what each one is missing.",
        },
  );
  return {
    engine: ENGINE_VERSION,
    schema: SCHEMA_VERSION,
    platform: process.platform,
    arch: process.arch,
    ok: checks.every((c) => c.status !== "fail"),
    checks,
    skills,
    skillProblems: registry.problems,
  };
}
