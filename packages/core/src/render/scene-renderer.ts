/**
 * Rendering frames of a scene: the browser passes for the graphics, ffmpeg for the subject and
 * the final composite. Opened once per render and asked for any frame in any order, which is
 * what stills and contact sheets need; proxy and final renders build on the same pieces.
 *
 * Without a matte nothing can sit behind the subject, so background layers are drawn in front
 * of it, under the foreground ones (composeProject reports this as an issue).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Scene, SceneIssue, SceneLayer } from "../compose/scene.js";
import type { Chrome } from "../runtime/chrome.js";
import { isSafeSkillPath } from "../skills/load.js";
import type { SkillRegistry } from "../skills/registry.js";
import { resolveAsset } from "../skills/themes.js";
import { CutMap } from "../timeline/index.js";
import { FileAllowList, launchBrowser, type RenderBrowser, type RenderPage } from "./browser.js";
import { cameraAt, subjectCrop } from "./camera.js";
import { compositeFrame, extractFrame } from "./frames.js";
import { buildPage, closesScript, closesStyle, type PageTemplate } from "./page.js";
import type { FrameError, PageLayer } from "./page-runtime.js";

export interface SceneRendererOptions {
  registry: SkillRegistry;
  /** Matte clip for the subject; null renders every layer in front of it. */
  matte?: string | null;
  chrome?: Chrome;
  signal?: AbortSignal;
}

export interface SceneRenderer {
  readonly scene: Scene;
  readonly browser: RenderBrowser;
  /** Problems found while rendering (missing templates, template errors, blocked requests). */
  readonly issues: SceneIssue[];
  /** Render timeline frame `frame` to a PNG file. */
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
  const matte = opts.matte ?? null;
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
  const passes = {
    bg: matte ? bgLayers.map(toPage) : [],
    fg: (matte ? fgLayers : [...bgLayers, ...fgLayers]).map(toPage),
  };
  for (const [id, v] of videoLayers) {
    if (!v.src) issue(`/layers/${id}`, `video layer "${id}" needs a file, not a skill asset`);
  }

  const palette = scene.theme.palette ?? {};
  const background = palette.background ?? "#000000";
  const browser = await launchBrowser(opts.chrome ? { chrome: opts.chrome } : {});
  allow.dir(browser.workDir);
  const pages: { bg: RenderPage | null; fg: RenderPage | null } = { bg: null, fg: null };
  try {
    const data = {
      size: scene.size,
      fps: scene.fps,
      frames: scene.frames,
      theme: scene.theme as { [k: string]: unknown },
      words: scene.words,
      captions: scene.captions,
      assets,
    };
    for (const pass of ["bg", "fg"] as const) {
      if (passes[pass].length === 0 && !(pass === "bg" && matte)) continue;
      const page = await browser.openPage({
        name: pass,
        html: buildPage({
          data: { ...data, layers: passes[pass] },
          templates: pageTemplates,
          background: pass === "bg" ? background : null,
        }),
        size: scene.size,
        transparent: pass === "fg",
        allow,
      });
      for (const e of page.loadErrors) issue("/layers", `a template failed to load: ${e}`);
      pages[pass] = page;
    }
  } catch (e) {
    await browser.close();
    throw e;
  }

  const map = new CutMap(scene.source.keeps);
  const saturation = scene.theme.colour?.saturation;
  const reportFrame = (errors: FrameError[], frame: number) => {
    for (const e of errors) {
      issue(e.layer ? `/layers/${e.layer}` : "/layers", `frame ${frame}: ${e.message}`);
    }
  };
  let n = 0;

  return {
    scene,
    browser,
    issues,
    async renderFrame(frame, out) {
      if (!Number.isInteger(frame) || frame < 0 || frame >= scene.frames) {
        throw new RangeError(`frame ${frame} is outside the edit (0–${scene.frames - 1})`);
      }
      signal?.throwIfAborted();
      const tag = `${n++}`;
      // Video layers: the frame each one shows, read by ffmpeg.
      const video: { [id: string]: string } = {};
      for (const l of [...passes.bg, ...passes.fg]) {
        const v = videoLayers.get(l.id);
        if (!v?.src || frame < l.from || frame >= l.to) continue;
        const file = path.join(browser.workDir, `video-${tag}-${l.id}.png`);
        await extractFrame(v.src, v.clipFrom + frame - l.from, scene.fps, file, signal);
        video[l.id] = pathToFileURL(file).href;
      }
      const pass = async (which: "bg" | "fg") => {
        const page = pages[which];
        if (!page) return undefined;
        const { png, errors } = await page.render(frame, { video });
        reportFrame(errors, frame);
        const file = path.join(browser.workDir, `${which}-${tag}.png`);
        await writeFile(file, png);
        return file;
      };
      const bg = await pass("bg");
      const fg = await pass("fg");
      const cam = cameraAt(scene.camera, frame, scene.size[0]);
      await compositeFrame({
        size: scene.size,
        fps: scene.fps,
        bg,
        fg,
        subject: {
          media: scene.source.file,
          frame: map.timelineToSource(frame),
          crop: subjectCrop(scene.source.size, scene.size, cam),
        },
        matte: matte ?? undefined,
        saturation,
        background,
        out,
        signal,
      });
      for (const url of browser.blocked.splice(0)) {
        issue("/layers", `a template tried to load ${url}, which is not allowed`);
      }
    },
    close: () => browser.close(),
  };
}
