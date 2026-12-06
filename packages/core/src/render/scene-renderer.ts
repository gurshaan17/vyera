/**
 * Rendering frames of a scene: the browser passes for the graphics, ffmpeg for the subject and
 * the final composite. Opened once per render and asked for any frame in any order, which is
 * what stills and contact sheets need; proxy and final renders build on the same pieces.
 *
 * Without a matte nothing can sit behind the subject, so background layers are drawn in front
 * of it, under the foreground ones (composeProject reports this as an issue).
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Scene, SceneIssue, SceneLayer } from "../compose/scene.js";
import type { Chrome } from "../runtime/chrome.js";
import { isSafeSkillPath } from "../skills/load.js";
import type { SkillRegistry } from "../skills/registry.js";
import { resolveAsset } from "../skills/themes.js";
import { CutMap } from "../timeline/index.js";
import { FileAllowList, launchBrowser, type RenderBrowser, type RenderPage } from "./browser.js";
import { type BaseFill, baseFill, cameraAt, cameraWindow } from "./camera.js";
import { compositeStill, extractFrame } from "./frames.js";
import { buildPage, closesScript, closesStyle, type PageTemplate, pageSize } from "./page.js";
import type { PageData, PageLayer } from "./page-runtime.js";

export interface SceneRendererOptions {
  registry: SkillRegistry;
  chrome?: Chrome;
  signal?: AbortSignal;
}

export interface SceneRenderer {
  readonly scene: Scene;
  readonly browser: RenderBrowser;
  /** Problems found while rendering (missing templates, template errors, blocked requests). */
  readonly issues: SceneIssue[];
  /** There is a background pass (the left half of each graphics image). */
  readonly hasBg: boolean;
  /** Colour behind everything. */
  readonly background: string;
  /** The subject's matte, or null. */
  readonly matte: string | null;
  /** How the subject fills the frame; null when the clip has no picture. */
  readonly fill: BaseFill | null;
  /** Render pages open, for rendering frames in parallel. */
  readonly workers: number;
  addWorkers(count: number): Promise<void>;
  /** The graphics of timeline frame `frame`, as PNG (`[ bg | fg ]` or `fg`), on page `worker`. */
  graphics(frame: number, worker?: number): Promise<Buffer>;
  /** Render timeline frame `frame`, composited, to a PNG file. */
  renderFrame(frame: number, out: string): Promise<void>;
  close(): Promise<void>;
}

const ASSET_REF = /asset:[a-z][a-z0-9-]*\/[^\s"'`()<>]+/g;

/** Loaded skill templates, and the issues of those that could not be loaded. */
async function loadTemplates(
  refs: Iterable<string>,
  registry: SkillRegistry,
): Promise<{ templates: PageTemplate[]; missing: Map<string, string> }> {
  const templates: PageTemplate[] = [];
  const missing = new Map<string, string>();
  for (const ref of refs) {
    const [skillName = "", component = ""] = ref.split("/");
    if (!registry.has(skillName)) {
      missing.set(ref, `skill "${skillName}" is not installed`);
      continue;
    }
    if (!isSafeSkillPath(`templates/${component}.js`)) {
      missing.set(ref, `"${component}" is not a valid component name`);
      continue;
    }
    const dir = path.join(registry.get(skillName).dir, "templates");
    const code = await readFile(path.join(dir, `${component}.js`), "utf8").catch(() => null);
    if (code === null) {
      missing.set(ref, `${skillName} has no template "${component}" (templates/${component}.js)`);
      continue;
    }
    const css = await readFile(path.join(dir, `${component}.css`), "utf8").catch(() => "");
    if (closesScript(code) || closesStyle(css)) {
      missing.set(ref, `${ref} contains a closing script or style tag`);
      continue;
    }
    templates.push({ ref, code, css });
  }
  return { templates, missing };
}

export async function openSceneRenderer(
  scene: Scene,
  opts: SceneRendererOptions,
): Promise<SceneRenderer> {
  const { registry, signal } = opts;
  // Without a matte every layer renders in front of the subject.
  const matte = scene.source.matte;
  const issues: SceneIssue[] = [];
  const seen = new Set<string>();
  const issue = (where: string, message: string) => {
    const key = `${where}\n${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({ where, message });
  };
  const layerWhere = (l: SceneLayer) => `/layers/${l.id}`;

  // Skill templates.
  const skillRefs = new Set(
    scene.layers.filter((l) => !l.template.startsWith("vyera/")).map((l) => l.template),
  );
  const { templates, missing } = await loadTemplates(skillRefs, registry);
  for (const l of scene.layers) {
    const why = missing.get(l.template);
    if (why) issue(layerWhere(l), `layer "${l.id}" was left out: ${why}`);
  }
  const layers = scene.layers.filter((l) => !missing.has(l.template));

  // Files the pages may load: assets named anywhere, image sources, the scratch folder.
  const allow = new FileAllowList();
  const assets: { [ref: string]: string } = {};
  const assetText = [
    JSON.stringify(scene.theme),
    JSON.stringify(layers.map((l) => l.props)),
    ...templates.flatMap((t) => [t.code, t.css]),
  ].join("\n");
  for (const ref of new Set(assetText.match(ASSET_REF) ?? [])) {
    try {
      const file = await resolveAsset(ref, registry);
      allow.file(file);
      assets[ref] = pathToFileURL(file).href;
    } catch (e) {
      issue("/look", `${ref}: ${(e as Error).message}`);
    }
  }
  // CSS cannot call Vyera.asset(), so its references are replaced by the files' addresses.
  const pageTemplates = templates.map((t) => ({
    ...t,
    css: t.css.replace(ASSET_REF, (r) => assets[r] ?? r),
  }));

  const videoLayers = new Map<string, { src: string; clipFrom: number }>();
  const toPage = (l: SceneLayer): PageLayer => {
    const props: { [k: string]: unknown } = { ...l.props };
    if (l.template === "vyera/image" && typeof props.src === "string") {
      const src = props.src;
      if (src.startsWith("asset:")) props.src = assets[src] ?? "";
      else {
        allow.file(src);
        props.src = pathToFileURL(src).href;
      }
    }
    if (l.template === "vyera/video" && typeof props.src === "string") {
      videoLayers.set(l.id, {
        src: props.src.startsWith("asset:") ? "" : props.src,
        clipFrom: typeof props.clipFrom === "number" ? props.clipFrom : 0,
      });
      delete props.src;
    }
    return { id: l.id, template: l.template, from: l.from, to: l.to, props };
  };
  const byZ = (a: SceneLayer, b: SceneLayer) => a.z - b.z;
  const bgLayers = layers.filter((l) => l.pass === "bg").sort(byZ);
  const fgLayers = layers.filter((l) => l.pass === "fg").sort(byZ);
  const bg = matte ? bgLayers.map(toPage) : null;
  const fg = (matte ? fgLayers : [...bgLayers, ...fgLayers]).map(toPage);
  for (const [id, v] of videoLayers) {
    if (!v.src) issue(`/layers/${id}`, `video layer "${id}" needs a file, not a skill asset`);
  }

  const background = scene.theme.palette?.background ?? "#000000";
  const data: PageData = {
    size: scene.size,
    fps: scene.fps,
    frames: scene.frames,
    theme: scene.theme as { [k: string]: unknown },
    words: scene.words,
    captions: scene.captions,
    bg,
    fg,
    background,
    assets,
  };
  const html = buildPage({ data, templates: pageTemplates });
  const browser = await launchBrowser(opts.chrome ? { chrome: opts.chrome } : {});
  allow.dir(browser.workDir);
  const pages: RenderPage[] = [];
  const openPage = async () => {
    const page = await browser.openPage({
      name: `frame-${pages.length}`,
      html,
      size: pageSize(data),
      transparent: true,
      allow,
    });
    if (pages.length === 0) {
      for (const e of page.loadErrors) issue("/layers", `a template failed to load: ${e}`);
    }
    pages.push(page);
    return page;
  };
  try {
    await openPage();
  } catch (e) {
    await browser.close();
    throw e;
  }

  const map = new CutMap(scene.source.keeps);
  const hasPicture = scene.source.size[0] > 0 && scene.source.size[1] > 0;
  const fill = hasPicture ? baseFill(scene.source.size, scene.size) : null;
  let n = 0;

  const graphics = async (frame: number, worker = 0): Promise<Buffer> => {
    if (!Number.isInteger(frame) || frame < 0 || frame >= scene.frames) {
      throw new RangeError(`frame ${frame} is outside the edit (0–${scene.frames - 1})`);
    }
    signal?.throwIfAborted();
    const page = pages[worker];
    if (!page) throw new RangeError(`there is no render page ${worker}`);
    const tag = `${n++}`;
    // Video layers: the frame each one shows, read by ffmpeg.
    const video: { [id: string]: string } = {};
    for (const l of [...(bg ?? []), ...fg]) {
      const v = videoLayers.get(l.id);
      if (!v?.src || frame < l.from || frame >= l.to) continue;
      const file = path.join(browser.workDir, `video-${tag}-${l.id}.png`);
      await extractFrame(v.src, v.clipFrom + frame - l.from, scene.fps, file, signal);
      video[l.id] = pathToFileURL(file).href;
    }
    const { png, errors } = await page.render(frame, { video });
    for (const e of errors) {
      issue(e.layer ? `/layers/${e.layer}` : "/layers", `frame ${frame}: ${e.message}`);
    }
    for (const url of browser.blocked.splice(0)) {
      issue("/layers", `a template tried to load ${url}, which is not allowed`);
    }
    for (const file of Object.values(video)) await rm(fileURLToPath(file), { force: true });
    return png;
  };

  return {
    scene,
    browser,
    issues,
    hasBg: bg !== null,
    background,
    matte,
    fill,
    get workers() {
      return pages.length;
    },
    async addWorkers(count) {
      while (pages.length < count) await openPage();
    },
    graphics,
    async renderFrame(frame, out) {
      const png = await graphics(frame);
      const file = path.join(browser.workDir, `graphics-${n}.png`);
      await writeFile(file, png);
      try {
        await compositeStill({
          size: scene.size,
          fps: scene.fps,
          graphics: file,
          hasBg: bg !== null,
          subject: fill
            ? {
                media: scene.source.file,
                frame: map.timelineToSource(frame),
                fill,
                matte,
              }
            : null,
          window: cameraWindow(scene.size, cameraAt(scene.camera, frame, scene.size[0])),
          saturation: scene.theme.colour?.saturation,
          background,
          out,
          signal,
        });
      } finally {
        await rm(file, { force: true });
      }
    },
    close: () => browser.close(),
  };
}
