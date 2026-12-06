#!/usr/bin/env node
/**
 * Vyera MCP server: a thin adapter over @vyera/core (spec §6.7). Each tool maps to one core
 * call and has a CLI equivalent.
 *
 * Long work (making an edit, rendering video) runs as a job: the tool returns a job id at once
 * and `vyera_job` reports progress, ETA and the result, so clients with short tool timeouts work.
 * Times are in seconds; decisions inside patches are in frames and word indices, as the
 * transcript shows them.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  composeProject,
  discoverSkills,
  doctor,
  ENGINE_VERSION,
  formatTranscript,
  type JobState,
  Jobs,
  loadProject,
  makeProject,
  renderContactSheet,
  renderStills,
  secondsToFrame,
  startRender,
  updateProject,
} from "@vyera/core";
import { z } from "zod";

const server = new McpServer({ name: "vyera", version: ENGINE_VERSION });
const jobs = new Jobs();

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const text = (value: unknown): Content => ({
  type: "text",
  text: typeof value === "string" ? value : JSON.stringify(value),
});
const image = async (file: string): Promise<Content> => ({
  type: "image",
  data: (await readFile(file)).toString("base64"),
  mimeType: file.endsWith(".png") ? "image/png" : "image/jpeg",
});

/** Run a tool body; failures come back as tool errors the agent can read and act on. */
async function run(body: () => Promise<Content[]>) {
  try {
    return { content: await body() };
  } catch (e) {
    return { content: [text((e as Error).message ?? String(e))], isError: true };
  }
}

/** Paths are taken relative to the server's working folder. */
const abs = (p: string) => path.resolve(p);

/** A job as an agent needs it: no pid, rounded numbers. */
const jobView = (j: JobState) => ({
  jobId: j.id,
  kind: j.kind,
  status: j.status,
  progress: Math.round(j.progress * 100) / 100,
  stage: j.stage,
  etaSeconds: j.eta,
  result: j.result,
  error: j.error,
});

/** Seconds on the edit → frames, clamped into it. */
async function framesAt(project: string, times: readonly number[]): Promise<number[]> {
  const { scene } = await composeProject(abs(project));
  return times.map((t) => Math.min(scene.frames - 1, Math.max(0, secondsToFrame(t, scene.fps))));
}

const projectArg = z
  .string()
  .describe("Project folder (`take1.vyera`), as returned by vyera_make.");

server.registerTool(
  "vyera_make",
  {
    title: "Make an edit",
    description:
      "Start a first edit of a clip in a skill's style: creates the project folder next to the clip, analyses it (transcript, pauses, subject matte as the skill needs), applies the skill's default recipe (cuts, emphasis, camera, layers) and renders a contact sheet. Runs as a job: returns a jobId; poll vyera_job until done, then look at the contact sheet with vyera_contact_sheet. The first run downloads models and can take minutes.",
    inputSchema: {
      clip: z.string().describe("Path to the source video."),
      skill: z.string().describe("Installed skill, e.g. `backdrop` (see vyera_skills)."),
      theme: z.string().optional().describe("`skill/theme`; the skill's default when omitted."),
      project: z.string().optional().describe("Project folder; `<clip>.vyera` by default."),
    },
  },
  ({ clip, skill, theme, project }) =>
    run(async () => {
      const job = await jobs.start(
        "make",
        { clip: abs(clip), skill, ...(theme ? { theme } : {}) },
        (ctx) =>
          makeProject(abs(clip), skill, {
            theme,
            dir: project ? abs(project) : undefined,
            signal: ctx.signal,
            onProgress: (p) =>
              ctx.progress(
                p.stage === "analyse"
                  ? 0.1 + 0.7 * (p.detail?.fraction ?? 0)
                  : p.stage === "edit"
                    ? 0.85
                    : 0.9,
                p.detail ? `${p.stage}: ${p.detail.analyser}` : p.stage,
              ),
          }),
      );
      return [text(jobView(job))];
    }),
);

server.registerTool(
  "vyera_render",
  {
    title: "Render video",
    description:
      "Start rendering the project as it is now: `proxy` (small, quick, for review) or `final` (full size, platform loudness). Writes renders/<take>.<mode>.mp4 and a .json beside it naming the revision. Returns a jobId; poll vyera_job.",
    inputSchema: {
      project: projectArg,
      mode: z.enum(["proxy", "final"]),
      out: z.string().optional().describe("Where to write the MP4 instead."),
    },
  },
  ({ project, mode, out }) =>
    run(async () => {
      const job = await startRender(jobs, abs(project), mode, out ? { out: abs(out) } : {});
      return [text(jobView(job))];
    }),
);

server.registerTool(
  "vyera_job",
  {
    title: "Job status",
    description:
      "Progress (0–1), stage, ETA in seconds, and when finished the result or error of a job started by vyera_make or vyera_render. Pass cancel: true to stop it.",
    inputSchema: {
      jobId: z.string(),
      cancel: z.boolean().optional(),
    },
  },
  ({ jobId, cancel }) =>
    run(async () => [text(jobView(cancel ? await jobs.cancel(jobId) : await jobs.get(jobId)))]),
);

server.registerTool(
  "vyera_transcript",
  {
    title: "Transcript",
    description:
      "The transcript, one phrase per line: `index:word` (indices are what decisions.emphasis and word fixes use), *emphasised* and ~cut~ words, each line's time on the edit and its source frames (what decisions.cuts keep ranges are written in).",
    inputSchema: {
      project: projectArg,
      from: z.number().min(0).optional().describe("Start, seconds on the edit."),
      to: z.number().min(0).optional().describe("End, seconds on the edit."),
    },
  },
  ({ project, from, to }) =>
    run(async () => {
      const { scene, words } = await composeProject(abs(project));
      return [text(formatTranscript(scene, words, { from, to }))];
    }),
);

server.registerTool(
  "vyera_update",
  {
    title: "Change the project",
    description:
      "Apply a JSON Patch (RFC 6902) to project.json and save it as a new revision. Common paths: /decisions/cuts (keep ranges in source frames), /decisions/emphasis ([{word, strength}] by transcript index), /decisions/camera ([{at, move, amount}], at in edit frames), /decisions/wordFixes, /layers, /look/overrides. The whole patch is checked against the schema first; nothing is saved if it fails. Returns the revision and any issues the edit has.",
    inputSchema: {
      project: projectArg,
      patch: z
        .array(
          z
            .object({
              op: z.enum(["add", "remove", "replace", "move", "copy", "test"]),
              path: z.string(),
              from: z.string().optional(),
              value: z.unknown().optional(),
            })
            .passthrough(),
        )
        .min(1),
      message: z.string().min(1).describe("What the change does, for the history."),
    },
  },
  ({ project, patch, message }) =>
    run(async () => {
      const r = await updateProject(
        abs(project),
        patch as Parameters<typeof updateProject>[1],
        message,
        { author: "agent" },
      );
      const { scene } = await composeProject(r.dir);
      return [
        text({
          revision: r.revision.number,
          changed: r.changed,
          frames: scene.frames,
          issues: scene.issues,
        }),
      ];
    }),
);

server.registerTool(
  "vyera_contact_sheet",
  {
    title: "Contact sheet",
    description:
      "One image of the edit as it is now: 6–9 frames with their times and captions. The default self-check after every change. Give times (seconds on the edit) to choose the frames, e.g. just after emphasised words.",
    inputSchema: {
      project: projectArg,
      times: z.array(z.number().min(0)).max(12).optional(),
    },
  },
  ({ project, times }) =>
    run(async () => {
      const frames = times ? await framesAt(project, times) : undefined;
      const r = await renderContactSheet(abs(project), frames ? { frames } : {});
      return [
        await image(r.file),
        text({ revision: r.revision, file: r.file, frames: r.frames, issues: r.issues }),
      ];
    }),
);

server.registerTool(
  "vyera_stills",
  {
    title: "Stills",
    description: "Exact frames of the edit at full size, at the given times (seconds on the edit).",
    inputSchema: {
      project: projectArg,
      times: z.array(z.number().min(0)).min(1).max(6),
    },
  },
  ({ project, times }) =>
    run(async () => {
      const r = await renderStills(abs(project), await framesAt(project, times));
      return [
        ...(await Promise.all(r.stills.map((s) => image(s.file)))),
        text({ revision: r.revision, stills: r.stills, issues: r.issues }),
      ];
    }),
);

server.registerTool(
  "vyera_skills",
  {
    title: "Skills",
    description:
      "`list`: installed skills with what they do. `info`: one skill's manifest, themes and recipe (SKILL.md), the rules to follow when editing in its style.",
    inputSchema: {
      action: z.enum(["list", "info"]),
      name: z.string().optional(),
    },
  },
  ({ action, name }) =>
    run(async () => {
      const registry = await discoverSkills();
      if (action === "list") {
        return [
          text(
            [...registry.skills.values()].map(({ manifest, source }) => ({
              name: manifest.name,
              version: manifest.version,
              description: manifest.description,
              extends: manifest.extends,
              themes: manifest.themes.map((t) => `${manifest.name}/${t}`),
              needs: manifest.needs,
              source,
            })),
          ),
        ];
      }
      if (!name) throw new Error("give the skill's name for info");
      const { manifest, instructions, themes } = registry.get(name);
      return [
        text({
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          extends: manifest.extends,
          themes: [...themes.keys()].map((t) => `${name}/${t}`),
          needs: manifest.needs,
        }),
        text(instructions),
      ];
    }),
);

server.registerTool(
  "vyera_project",
  {
    title: "Project",
    description:
      "The project's current state: revision, look, decisions and layers (project.json), plus the edit's length and any issues.",
    inputSchema: { project: projectArg },
  },
  ({ project }) =>
    run(async () => {
      const loaded = await loadProject(abs(project));
      const { scene } = await composeProject(loaded.dir);
      return [
        text({
          dir: loaded.dir,
          revision: loaded.revision.number,
          frames: scene.frames,
          fps: scene.fps,
          project: loaded.project,
          issues: scene.issues,
        }),
      ];
    }),
);

server.registerTool(
  "vyera_doctor",
  {
    title: "Vyera doctor",
    description:
      "Check that this machine can run Vyera (Node, ffmpeg, ffprobe, whisper.cpp, Chrome) and which installed skills can run, and why not. Returns a JSON health report.",
    inputSchema: {},
  },
  () => run(async () => [text(await doctor())]),
);

await server.connect(new StdioServerTransport());
