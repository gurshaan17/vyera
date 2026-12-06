/**
 * Rendering a project folder to video (spec §6.5): the edit as it is now, to
 *
 *   renders/take1.final.mp4        (or take1.proxy.mp4)
 *   renders/take1.final.json       what it shows: revision, size, loudness, issues
 *
 * The sidecar is written after the video, so a reader that finds it can trust the video is the
 * revision it names.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Fps } from "@vyera/schema";
import type { MixResult } from "../audio/mix.js";
import { composeProject } from "../compose/project.js";
import type { SceneIssue } from "../compose/scene.js";
import { PROJECT_EXT, RENDERS_DIR } from "../project/folder.js";
import { writeJsonAtomic } from "../project/io.js";
import type { JobState, Jobs } from "../runtime/jobs.js";
import { discoverSkills } from "../skills/registry.js";
import { frameToSeconds } from "../timeline/index.js";
import { ENGINE_VERSION } from "../version.js";
import type { RenderOptions } from "./stills.js";
import { renderVideo, type VideoMode, type VideoProgress } from "./video.js";

export interface RenderProjectOptions extends RenderOptions {
  /** Where to write the video; `renders/<take>.<mode>.mp4` by default. */
  out?: string | undefined;
  onProgress?: ((p: VideoProgress) => void) | undefined;
}

export interface RenderProjectResult {
  file: string;
  /** The sidecar describing the render. */
  info: string;
  revision: number;
  mode: VideoMode;
  size: [number, number];
  fps: Fps;
  frames: number;
  seconds: number;
  loudness: MixResult["loudness"];
  /** The scene's issues and any found while rendering. */
  issues: SceneIssue[];
}

/** `take1` for `…/take1.vyera`. */
export function takeName(projectDir: string): string {
  const base = path.basename(path.resolve(projectDir));
  return base.endsWith(PROJECT_EXT) ? base.slice(0, -PROJECT_EXT.length) || "render" : base;
}

/** Render the project to a proxy or final MP4. */
export async function renderProject(
  dir: string,
  mode: VideoMode,
  opts: RenderProjectOptions = {},
): Promise<RenderProjectResult> {
  const registry = opts.registry ?? (await discoverSkills());
  const composed = await composeProject(dir, {
    registry,
    ...(opts.cache ? { cache: opts.cache } : {}),
  });
  const { scene } = composed;
  const projectDir = composed.project.dir;
  const revision = composed.project.revision.number;
  const file = path.resolve(
    opts.out ?? path.join(projectDir, RENDERS_DIR, `${takeName(projectDir)}.${mode}.mp4`),
  );
  const info = `${file.replace(/\.mp4$/i, "")}.json`;

  const workDir = await mkdtemp(path.join(os.tmpdir(), `vyera-${mode}-`));
  try {
    const video = await renderVideo(scene, {
      mode,
      registry,
      out: file,
      workDir,
      chrome: opts.chrome,
      signal: opts.signal,
      onProgress: opts.onProgress,
    });
    const result: RenderProjectResult = {
      file,
      info,
      revision,
      mode,
      size: video.size,
      fps: scene.fps,
      frames: scene.frames,
      seconds: frameToSeconds(scene.frames, scene.fps),
      loudness: video.loudness,
      issues: [...scene.issues, ...video.issues],
    };
    await writeJsonAtomic(info, {
      engine: ENGINE_VERSION,
      renderedAt: new Date().toISOString(),
      file: path.basename(file),
      revision,
      mode,
      look: scene.themeRef,
      size: result.size,
      fps: result.fps,
      frames: result.frames,
      seconds: result.seconds,
      loudness: result.loudness,
      issues: result.issues,
    });
    return result;
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Start rendering the project as a background job (`vyera_render`); poll it with `jobs.get`. */
export function startRender(
  jobs: Jobs,
  dir: string,
  mode: VideoMode,
  opts: Omit<RenderProjectOptions, "signal" | "onProgress"> = {},
): Promise<JobState<RenderProjectResult>> {
  return jobs.start(
    "render",
    { project: path.resolve(dir), mode, ...(opts.out ? { out: path.resolve(opts.out) } : {}) },
    (ctx) =>
      renderProject(dir, mode, {
        ...opts,
        signal: ctx.signal,
        onProgress: (p) => ctx.progress(p.fraction, p.stage),
      }),
  );
}
