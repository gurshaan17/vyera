/**
 * The two quick render modes (spec §6.2): `stills`, exact frames at given times, and
 * `contact-sheet`, one image of several annotated frames that an agent looks at to check its
 * edit. Both render the project as it is now; file names carry the revision they show.
 *
 *   renders/stills/r0007-f000126.png
 *   renders/contact-sheet-r0007.jpg
 */
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AnalysisCache } from "../analysis/cache.js";
import { composeProject } from "../compose/project.js";
import type { Scene, SceneIssue } from "../compose/scene.js";
import { RENDERS_DIR } from "../project/folder.js";
import type { Chrome } from "../runtime/chrome.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { frameToSeconds } from "../timeline/index.js";
import { FileAllowList } from "./browser.js";
import { openSceneRenderer, type SceneRenderer } from "./scene-renderer.js";

export interface RenderOptions {
  cache?: AnalysisCache;
  registry?: SkillRegistry;
  chrome?: Chrome;
  signal?: AbortSignal;
}

export interface Still {
  frame: number;
  /** Time on the edited timeline, for people. */
  seconds: number;
  file: string;
}

export interface StillsResult {
  revision: number;
  stills: Still[];
  /** The scene's issues and any found while rendering. */
  issues: SceneIssue[];
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** `m:ss.cc` for a timeline position. */
export function timecode(seconds: number): string {
  const cs = Math.round(seconds * 100);
  return `${Math.floor(cs / 6000)}:${pad(Math.floor(cs / 100) % 60, 2)}.${pad(cs % 100, 2)}`;
}

/** `count` frames spread evenly over the edit, each in the middle of its share. */
export function spreadFrames(frames: number, count: number): number[] {
  const n = Math.max(1, Math.min(count, frames));
  return [...new Set(Array.from({ length: n }, (_, i) => Math.floor(((i + 0.5) * frames) / n)))];
}

async function withRenderer<T>(
  dir: string,
  opts: RenderOptions,
  fn: (r: SceneRenderer, ctx: { dir: string; revision: number; scene: Scene }) => Promise<T>,
): Promise<T> {
  const registry = opts.registry ?? (await discoverSkills());
  const composed = await composeProject(dir, {
    registry,
    ...(opts.cache ? { cache: opts.cache } : {}),
  });
  const renderer = await openSceneRenderer(composed.scene, {
    registry,
    // The matte analyser is not wired in yet, so everything renders in front of the subject.
    matte: null,
    ...(opts.chrome ? { chrome: opts.chrome } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  try {
    return await fn(renderer, {
      dir: composed.project.dir,
      revision: composed.project.revision.number,
      scene: composed.scene,
    });
  } finally {
    await renderer.close();
  }
}

function checkFrames(frames: readonly number[], scene: Scene): void {
  for (const f of frames) {
    if (!Number.isInteger(f) || f < 0 || f >= scene.frames) {
      throw new RangeError(
        `frame ${f} is outside the edit, which has ${scene.frames} frames (0–${scene.frames - 1})`,
      );
    }
  }
}

/** Render exact frames of the edit as PNG files. */
export async function renderStills(
  dir: string,
  frames: readonly number[],
  opts: RenderOptions = {},
): Promise<StillsResult> {
  if (frames.length === 0) throw new RangeError("give at least one frame to render");
  return withRenderer(dir, opts, async (r, { dir: projectDir, revision, scene }) => {
    checkFrames(frames, scene);
    const outDir = path.join(projectDir, RENDERS_DIR, "stills");
    await mkdir(outDir, { recursive: true });
    const stills: Still[] = [];
    for (const frame of [...new Set(frames)]) {
      const file = path.join(outDir, `r${pad(revision, 4)}-f${pad(frame, 6)}.png`);
      // Write beside the target and rename, so a reader never sees half a file.
      const tmp = `${file}.${process.pid}.tmp.png`;
      await r.renderFrame(frame, tmp);
      await rename(tmp, file);
      stills.push({ frame, seconds: frameToSeconds(frame, scene.fps), file });
    }
    return { revision, stills, issues: [...scene.issues, ...r.issues] };
  });
}

export interface ContactSheetOptions extends RenderOptions {
  /** Frames to show; spread over the edit when omitted. */
  frames?: readonly number[];
  /** How many frames to spread when `frames` is omitted (6–9 reads well). */
  count?: number;
}

export interface ContactSheetFrame {
  frame: number;
  seconds: number;
  /** The caption line on screen at that frame, if any. */
  caption: string | null;
}

export interface ContactSheetResult {
  revision: number;
  file: string;
  frames: ContactSheetFrame[];
  issues: SceneIssue[];
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

function captionAt(scene: Scene, frame: number): string | null {
  const line = scene.captions?.find((l) => frame >= l.from && frame < l.to);
  return line ? line.words.map((w) => w.text).join(" ") : null;
}

/** One JPEG of several annotated frames: the agent's default visual self-check. */
export function renderContactSheet(
  dir: string,
  opts: ContactSheetOptions = {},
): Promise<ContactSheetResult> {
  return withRenderer(dir, opts, async (r, { dir: projectDir, revision, scene }) => {
    const frames = opts.frames
      ? [...new Set(opts.frames)].sort((a, b) => a - b)
      : spreadFrames(scene.frames, opts.count ?? 9);
    if (frames.length === 0) throw new RangeError("give at least one frame to show");
    checkFrames(frames, scene);

    const tiles: (ContactSheetFrame & { file: string })[] = [];
    for (const [i, frame] of frames.entries()) {
      const file = path.join(r.browser.workDir, `sheet-${i}.png`);
      await r.renderFrame(frame, file);
      tiles.push({
        frame,
        seconds: frameToSeconds(frame, scene.fps),
        caption: captionAt(scene, frame),
        file,
      });
    }

    const [w, h] = scene.size;
    const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;
    const tileW = h >= w ? 320 : 480;
    const tileH = Math.round((tileW * h) / w);
    const gap = 16;
    const labelH = 58;
    const headerH = 44;
    const rows = Math.ceil(tiles.length / cols);
    const sheetW = cols * tileW + (cols + 1) * gap;
    const sheetH = headerH + rows * (tileH + labelH) + (rows + 1) * gap;
    const total = timecode(frameToSeconds(scene.frames, scene.fps));
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src file:">
<style>
html, body { margin: 0; width: ${sheetW}px; height: ${sheetH}px; background: #111; color: #eee;
  font: 15px/1.3 system-ui, "Helvetica Neue", Arial, sans-serif; overflow: hidden; }
header { height: ${headerH}px; padding: ${gap}px ${gap}px 0; box-sizing: border-box; color: #aaa; }
main { display: grid; grid-template-columns: repeat(${cols}, ${tileW}px); gap: ${gap}px; padding: ${gap}px; }
figure { margin: 0; }
img { display: block; width: ${tileW}px; height: ${tileH}px; background: #000; }
figcaption { height: ${labelH}px; padding-top: 6px; box-sizing: border-box; overflow: hidden; }
b { color: #fff; } i { color: #999; font-style: normal; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style></head><body>
<header>revision ${revision} · ${esc(scene.themeRef)} · ${total} · ${scene.frames} frames${scene.issues.length ? ` · ${scene.issues.length} issue(s)` : ""}</header>
<main>${tiles
      .map(
        (t, i) =>
          `<figure><img src="${pathToFileURL(t.file).href}"><figcaption><b>${i + 1}</b> · ${timecode(t.seconds)} · frame ${t.frame}<i>${t.caption ? esc(t.caption) : "&nbsp;"}</i></figcaption></figure>`,
      )
      .join("")}</main></body></html>`;

    const page = await r.browser.openPage({
      name: "contact-sheet",
      html,
      size: [sheetW, sheetH],
      transparent: false,
      allow: new FileAllowList().dir(r.browser.workDir),
    });
    const jpeg = await page.capture("jpeg", 85);
    await page.close();

    const outDir = path.join(projectDir, RENDERS_DIR);
    await mkdir(outDir, { recursive: true });
    const file = path.join(outDir, `contact-sheet-r${pad(revision, 4)}.jpg`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, jpeg);
    await rename(tmp, file);
    return {
      revision,
      file,
      frames: tiles.map(({ file: _f, ...t }) => t),
      issues: [...scene.issues, ...r.issues],
    };
  });
}
