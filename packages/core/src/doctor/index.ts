import { spawnSync } from "node:child_process";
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

function checkBinary(id: string, command: string): DoctorCheck {
  const result = spawnSync(command, ["-version"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    return {
      id,
      status: "fail",
      detail: `${command} not found on PATH`,
      fix: `Install ${command} (Vyera will download a static build in a later release).`,
    };
  }
  const firstLine = result.stdout.split("\n")[0]?.trim() ?? command;
  return { id, status: "ok", detail: firstLine };
}

/** Environment health report (spec §6.8). Every check is local; nothing touches the network. */
export function doctor(): DoctorReport {
  const checks = [checkNode(), checkBinary("ffmpeg", "ffmpeg"), checkBinary("ffprobe", "ffprobe")];
  return {
    engine: ENGINE_VERSION,
    schema: SCHEMA_VERSION,
    platform: process.platform,
    arch: process.arch,
    ok: checks.every((c) => c.status !== "fail"),
    checks,
  };
}
