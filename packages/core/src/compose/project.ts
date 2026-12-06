/**
 * Composing a project folder: load the project, the exact analysis outputs its
 * `analysis.lock.json` names, and the installed skill's theme, then compose.
 */
import path from "node:path";
import type { AnalyserName, Word } from "@vyera/schema";
import { AnalysisCache, type CacheEntry } from "../analysis/cache.js";
import type { MatteResult } from "../analysis/matte.js";
import type { NormaliseResult } from "../analysis/normalise.js";
import { readAnalysisLock } from "../analysis/project.js";
import type { WordsResult } from "../analysis/words.js";
import { type LoadedProject, loadProject, sourcePath } from "../project/folder.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { resolveLook } from "../skills/themes.js";
import { ComposeError, compose } from "./compose.js";
import type { Scene } from "./scene.js";

export interface ComposeProjectOptions {
  cache?: AnalysisCache;
  registry?: SkillRegistry;
}

export interface ComposedProject {
  project: LoadedProject;
  scene: Scene;
  /** The source transcript (before cuts and fixes), or null when it has not been made. */
  words: Word[] | null;
}

export async function composeProject(
  dir: string,
  opts: ComposeProjectOptions = {},
): Promise<ComposedProject> {
  const loaded = await loadProject(dir);
  const { project } = loaded;
  const lock = await readAnalysisLock(loaded.dir);
  if (!lock?.analysers.normalise) {
    throw new ComposeError(
      `${loaded.dir} has not been analysed yet; analyse it (at least "normalise") first`,
    );
  }
  if (lock.source !== project.source.sha256) {
    throw new ComposeError(
      "the analysis is for a different clip than the project's source; analyse it again",
    );
  }

  const cache = opts.cache ?? new AnalysisCache();
  const entry = async <T>(name: AnalyserName): Promise<CacheEntry<T> | undefined> => {
    const locked = lock.analysers[name];
    if (!locked) return undefined;
    const hit = await cache.getByKey<T>(lock.source, locked.ref, locked.cacheKey);
    if (!hit) {
      throw new ComposeError(
        `the cached ${locked.ref} output is missing (the cache was cleared?); analyse again`,
      );
    }
    return hit;
  };
  const normalise = (await entry<NormaliseResult>("normalise")) as CacheEntry<NormaliseResult>;
  const words = await entry<WordsResult>("words");
  const matte = await entry<MatteResult>("matte");

  const registry = opts.registry ?? (await discoverSkills());
  const theme = resolveLook(project.look, registry);

  const scene = compose({
    project,
    theme,
    media: normalise.result.file
      ? path.join(normalise.dir, normalise.result.file)
      : sourcePath(loaded),
    sourceFrames: normalise.result.frames,
    sourceSize: normalise.result.size,
    matte: matte?.result.file ? path.join(matte.dir, matte.result.file) : null,
    words: words?.result.words ?? null,
    projectDir: loaded.dir,
  });

  const skill = registry.get(project.look.skill.name);
  if (skill.manifest.version !== project.look.skill.version) {
    scene.issues.push({
      where: "/look/skill/version",
      message: `the project was made with ${skill.manifest.name} ${project.look.skill.version}; ${skill.manifest.version} is installed`,
    });
  }
  if (scene.needsMatte && !lock.analysers.matte) {
    scene.issues.push({
      where: "/layers",
      message: "layers behind the subject need the matte analysis; run it, or they render in front",
    });
  }
  return { project: loaded, scene, words: words?.result.words ?? null };
}
