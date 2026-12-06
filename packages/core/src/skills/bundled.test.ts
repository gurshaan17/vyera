/**
 * The skills that ship with Vyera (`skills/` in the repository): they load, their themes
 * resolve, and the backdrop word renders behind the speaker, fitted to the frame.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SCENE_VERSION, type Scene } from "../compose/scene.js";
import { openSceneRenderer } from "../render/scene-renderer.js";
import { hasChrome } from "../runtime/chrome.js";
import { hasFfmpeg, makeLavfi, rawPixels } from "../testing/media.js";
import { bundledSkillsDir, discoverSkills, type SkillRegistry } from "./registry.js";
import { resolveTheme } from "./themes.js";

const bundled = bundledSkillsDir();

describe.runIf(bundled)("bundled skills", () => {
  let registry: SkillRegistry;
  beforeAll(async () => {
    registry = await discoverSkills([{ dir: bundled as string, source: "bundled" }]);
  });

  it("load without problems", () => {
    expect(registry.problems).toEqual([]);
    expect(registry.get("backdrop").manifest.extends).toBe("base");
  });

  it("resolve backdrop/ink on top of base/clean, fonts and all", () => {
    const { chain, theme } = resolveTheme("backdrop/ink", registry);
    expect(chain).toEqual(["base/clean", "backdrop/ink"]);
    expect(theme.fonts).toEqual({
      "Archivo Black": "asset:base/assets/fonts/ArchivoBlack-Regular.ttf",
      Anton: "asset:backdrop/assets/fonts/Anton-Regular.ttf",
    });
    expect(theme.typography?.captions?.family).toBe("Archivo Black");
    expect(theme.typography?.word?.family).toBe("Anton");
    expect(theme.palette?.accent).toBe("#FF8A1F");
  });
});

describe.runIf(bundled && hasFfmpeg() && hasChrome())("backdrop/word", { timeout: 60_000 }, () => {
  let tmp: string;
  let registry: SkillRegistry;
  let clip: string;
  let matte: string;
  const size: [number, number] = [216, 384];

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-backdrop-"));
    registry = await discoverSkills([{ dir: bundled as string, source: "bundled" }]);
    // A dark grey "room"; the speaker is the left half of the frame.
    clip = await makeLavfi(path.join(tmp, "clip.mp4"), "color=c=0x303030:s=216x384");
    matte = await makeLavfi(
      path.join(tmp, "matte.mkv"),
      "color=c=black:s=216x384,drawbox=x=0:y=0:w=108:h=384:color=white:t=fill",
    );
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true, maxRetries: 5 }));

  const scene = (word: string): Scene => ({
    scene: SCENE_VERSION,
    fps: [30, 1],
    size,
    frames: 30,
    source: { file: clip, frames: 30, size, matte, keeps: [{ from: 0, to: 30 }] },
    themeRef: "backdrop/ink",
    theme: resolveTheme("backdrop/ink", registry).theme,
    words: [
      { index: 0, text: "my", from: 0, to: 4, clipped: false, emphasis: 0 },
      { index: 1, text: `${word},`, from: 4, to: 12, clipped: false, emphasis: 1 },
    ],
    captions: null,
    layers: [
      {
        id: "backdrop-word",
        template: "backdrop/word",
        pass: "bg",
        from: 0,
        to: 30,
        z: 0,
        origin: "skill",
        props: { y: 0.5 },
      },
    ],
    camera: [],
    sfx: [],
    music: null,
    needsMatte: true,
    output: { platform: "generic-vertical", loudness: -14 },
    issues: [],
  });

  /** Columns of the middle row that are bright (the white word). */
  const brightColumns = async (file: string) => {
    const px = await rawPixels(file);
    const row = size[1] / 2;
    const cols: number[] = [];
    for (let x = 0; x < size[0]; x++) {
      const i = (row * size[0] + x) * 3;
      if ((px[i] ?? 0) > 200 && (px[i + 1] ?? 0) > 200 && (px[i + 2] ?? 0) > 200) cols.push(x);
    }
    return cols;
  };

  it("shows the emphasised word behind the speaker, fitted to the frame", async () => {
    const r = await openSceneRenderer(scene("hometown"), { registry });
    try {
      expect(r.issues).toEqual([]);
      const before = path.join(tmp, "before.png");
      const after = path.join(tmp, "after.png");
      await r.renderFrame(2, before);
      await r.renderFrame(20, after);
      // Not yet spoken: nothing.
      expect(await brightColumns(before)).toEqual([]);
      const cols = await brightColumns(after);
      // Only right of the speaker, who stands in front of it…
      expect(cols.length).toBeGreaterThan(20);
      expect(Math.min(...cols)).toBeGreaterThanOrEqual(108);
      // …and the long word fits inside the frame.
      expect(Math.max(...cols)).toBeLessThan(size[0] - 1);
    } finally {
      await r.close();
    }
  });

  it("fits short and long words to about the same width", async () => {
    // Without a matte the word is drawn in front, so its whole width shows.
    const width = async (word: string) => {
      const s = scene(word);
      s.source = { ...s.source, matte: null };
      const r = await openSceneRenderer(s, { registry });
      try {
        const out = path.join(tmp, `${word}.png`);
        await r.renderFrame(20, out);
        const cols = await brightColumns(out);
        return Math.max(...cols) - Math.min(...cols);
      } finally {
        await r.close();
      }
    };
    const wide = await width("hometown");
    const narrow = await width("family");
    expect(wide).toBeLessThanOrEqual(size[0]);
    expect(Math.abs(wide - narrow)).toBeLessThan(size[0] * 0.1);
  });
});
