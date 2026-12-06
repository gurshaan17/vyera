import { findTool, type ToolName, ToolNotFoundError } from "../runtime/index.js";
import { ENGINE_VERSION, SCHEMA_VERSION } from "../version.js";

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  engine: string;
  schema: string;
  platform: string;
  arch: string;
  ok: boolean;
  checks: DoctorCheck[];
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

function checkTool(name: ToolName): DoctorCheck {
  try {
    const tool = findTool(name);
    return { id: name, status: "ok", detail: `${tool.version} (${tool.path})` };
  } catch (e) {
    if (!(e instanceof ToolNotFoundError)) throw e;
    return {
      id: name,
      status: "fail",
      detail: `${name} not found`,
      fix: `Install ffmpeg, or set VYERA_${name.toUpperCase()} to its path.`,
    };
  }
}

/** Environment health report (spec §6.8). Every check is local; nothing touches the network. */
export function doctor(): DoctorReport {
  const checks = [checkNode(), checkTool("ffmpeg"), checkTool("ffprobe")];
  return {
    engine: ENGINE_VERSION,
    schema: SCHEMA_VERSION,
    platform: process.platform,
    arch: process.arch,
    ok: checks.every((c) => c.status !== "fail"),
    checks,
  };
}
