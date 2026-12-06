import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SCENE_VERSION, type Scene, type SceneLayer } from "../compose/scene.js";
import { hasChrome } from "../runtime/chrome.js";
import { discoverSkills, type SkillRegistry } from "../skills/registry.js";
import { hasFfmpeg, makeImage, makeLavfi, pixelAt } from "../testing/media.js";
import { openSceneRenderer } from "./scene-renderer.js";

type RGB = [number, number, number];
const near = (got: RGB, want: RGB, tol = 14) =>
  got.every((v, i) => Math.abs(v - (want[i] ?? 0)) <= tol);

const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];
const GREEN: RGB = [0, 255, 0];
const GREY: RGB = [128, 128, 128];

describe.runIf(hasFfmpeg() && hasChrome())("openSceneRenderer", { timeout: 60_000 }, () => {
  let tmp: string;
  let registry: SkillRegistry;
  let subject: string;
  let matte: string;
  let outside: string;

  // A 216×384 output is a 1080×1920 frame at a fifth of the size: layer coordinates are in the
  // 1080-wide frame, so x = 540 is the middle.
  const size: [number, number] = [216, 384];
  const layer = (l: Partial<SceneLayer> & Pick<SceneLayer, "id" | "template">): SceneLayer => ({
    pass: "fg",
    from: 0,
    to: 30,
    z: 0,
    origin: "skill",
    props: {},
    ...l,
  });
  const scene = (layers: SceneLayer[], extra: Partial<Scene> = {}): Scene => ({
    scene: SCENE_VERSION,
    fps: [30, 1],
    size,
    frames: 30,
    source: {
      file: subject,
      frames: 30,
      size: [216, 384],
      matte: null,
      keeps: [{ from: 0, to: 30 }],
    },
    themeRef: "demo/plain",
    theme: { palette: { accent: "#00FF00", background: "#000000" } },
    words: [],
    captions: null,
    layers,
    camera: [],
    sfx: [],
    music: null,
    needsMatte: layers.some((l) => l.pass === "bg"),
    output: { platform: "generic-vertical", loudness: -14 },
    issues: [],
    ...extra,
  });
  const leftHalf = { shape: "rect", x: 0, y: 0, w: 540, h: 1920, fill: "#FF0000" };
  const full = { shape: "rect", fill: "#0000FF" };

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-scene-render-"));
    subject = await makeLavfi(path.join(tmp, "grey.mp4"), "color=c=0x808080:s=216x384");
    matte = await makeLavfi(
      path.join(tmp, "matte.mp4"),
      "color=c=black:s=216x384,drawbox=x=0:y=0:w=108:h=384:color=white:t=fill",
    );
    outside = await makeImage(path.join(tmp, "outside.png"), "color=c=red:s=8x8");

    const skill = path.join(tmp, "skills", "demo");
    await mkdir(path.join(skill, "templates"), { recursive: true });
    await mkdir(path.join(skill, "assets"), { recursive: true });
    await makeImage(path.join(skill, "assets", "dot.png"), "color=c=0x00ff00:s=8x8");
    await writeFile(
      path.join(skill, "manifest.json"),
      JSON.stringify({
        name: "demo",
        version: "0.1.0",
        engine: ">=0.0",
        description: "demo",
        inputs: ["talking-head"],
        license: "Apache-2.0",
        assetLicenses: [{ path: "assets/", license: "CC0-1.0", source: "test" }],
      }),
    );
    await writeFile(path.join(skill, "SKILL.md"), "# demo");
    // Fills the bottom half with the theme accent, through a class from its CSS file.
    await writeFile(
      path.join(skill, "templates", "box.js"),
      `Vyera.define("box", { render: (f, p, theme, ctx) => '<div class="demo-box" style="top:' + ctx.height / 2 + 'px;background:' + Vyera.colour("palette:accent", "#fff") + '"></div>' });`,
    );
    await writeFile(
      path.join(skill, "templates", "box.css"),
      ".demo-box { position: absolute; left: 0; right: 0; bottom: 0; }",
    );
    // An image from the skill's own assets.
    await writeFile(
      path.join(skill, "templates", "dot.js"),
      `Vyera.define("dot", { render: () => '<img src="' + Vyera.asset("asset:demo/assets/dot.png") + '" style="position:absolute;left:0;top:0;width:100%;height:100%">' });`,
    );
    await writeFile(
      path.join(skill, "templates", "broken.js"),
      `Vyera.define("broken", { render: () => { throw new Error("nope"); } });`,
    );
    await writeFile(
      path.join(skill, "templates", "sneaky.js"),
      `Vyera.define("sneaky", { render: () => '<img src="${pathToFileURL(outside).href}"><img src="https://example.com/x.png">' });`,
    );
    await writeFile(
      path.join(skill, "templates", "random.js"),
      `Vyera.define("random", { render: () => '<div style="position:absolute;inset:0;background:hsl(' + Math.floor(Math.random() * 360) + ',80%,50%)"></div>' });`,
    );
    registry = await discoverSkills([{ dir: path.join(tmp, "skills"), source: "extra" }]);
    expect(registry.problems).toEqual([]);
  }, 60_000);
  afterAll(() => rm(tmp, { recursive: true, force: true }));

  const render = async (s: Scene, frames: number[], opts: { matte?: string } = {}) => {
    const withMatte = { ...s, source: { ...s.source, matte: opts.matte ?? null } };
    const r = await openSceneRenderer(withMatte, { registry });
    try {
      const files: string[] = [];
      for (const f of frames) {
        const out = path.join(tmp, `out-${Math.random().toString(36).slice(2)}.png`);
        await r.renderFrame(f, out);
        files.push(out);
      }
      return { files, issues: r.issues };
    } finally {
      await r.close();
    }
  };

  it("draws foreground layers over the subject, scaled from the 1080-wide frame", async () => {
    const { files, issues } = await render(
      scene([layer({ id: "red", template: "vyera/shape", props: leftHalf })]),
      [0],
    );
    const [out = ""] = files;
    expect(issues).toEqual([]);
    expect(near(await pixelAt(out, 50, 200), RED)).toBe(true);
    expect(near(await pixelAt(out, 160, 200), GREY)).toBe(true);
  });

  it("puts background layers behind the subject only where the matte allows", async () => {
    const s = scene([layer({ id: "blue", template: "vyera/shape", pass: "bg", props: full })]);
    const { files } = await render(s, [5], { matte });
    const [out = ""] = files;
    expect(near(await pixelAt(out, 50, 200), GREY)).toBe(true);
    expect(near(await pixelAt(out, 160, 200), BLUE)).toBe(true);
  });

  it("without a matte, draws background layers in front, under the foreground", async () => {
    const s = scene([
      layer({ id: "red", template: "vyera/shape", props: leftHalf, z: 0 }),
      layer({ id: "blue", template: "vyera/shape", pass: "bg", props: full, z: 0 }),
    ]);
    const { files } = await render(s, [0]);
    const [out = ""] = files;
    expect(near(await pixelAt(out, 50, 200), RED)).toBe(true);
    expect(near(await pixelAt(out, 160, 200), BLUE)).toBe(true);
  });

  it("styles captions from the theme", async () => {
    const word = { index: 0, text: "WWWWWWWWWWWW", from: 0, to: 30, clipped: false, emphasis: 0 };
    const s = scene(
      [layer({ id: "c", template: "vyera/captions", props: { style: "theme:captions" } })],
      {
        theme: {
          palette: { text: "#FFFFFF" },
          typography: { captions: { family: 'Odd "Name"', size: 200, weight: 900 } },
          captions: { background: "#00FF00", shadow: false },
        },
        captions: [{ from: 0, to: 30, words: [word] }],
      },
    );
    const { files, issues } = await render(s, [0]);
    expect(issues).toEqual([]);
    // At 200 px the line fills the width, so its box covers both sides of the frame.
    for (const x of [30, 186]) {
      expect(near(await pixelAt(files[0] ?? "", x, 276), GREY), `x=${x}`).toBe(false);
    }
  });

  it("only shows a layer between its from and to", async () => {
    const s = scene([
      layer({ id: "red", template: "vyera/shape", props: leftHalf, from: 10, to: 20 }),
    ]);
    const { files } = await render(s, [9, 10, 19, 20]);
    const colours = await Promise.all(files.map((f) => pixelAt(f, 50, 200)));
    expect(colours.map((c) => near(c, RED))).toEqual([false, true, true, false]);
  });

  it("runs skill templates with their CSS, theme and assets", async () => {
    const s = scene([
      layer({ id: "dot", template: "demo/dot", z: 0 }),
      layer({ id: "box", template: "demo/box", z: 1 }),
    ]);
    const { files, issues } = await render(s, [0]);
    const [out = ""] = files;
    expect(issues).toEqual([]);
    // The dot image fills the frame; the box covers the bottom half, both green.
    expect(near(await pixelAt(out, 100, 100), GREEN)).toBe(true);
    expect(near(await pixelAt(out, 100, 300), GREEN)).toBe(true);
  });

  it("reports missing and failing templates, and still renders the rest", async () => {
    const s = scene([
      layer({ id: "red", template: "vyera/shape", props: leftHalf }),
      layer({ id: "gone", template: "demo/nothing" }),
      layer({ id: "elsewhere", template: "other/thing" }),
      layer({ id: "bad", template: "demo/broken" }),
    ]);
    const { files, issues } = await render(s, [0, 1]);
    expect(near(await pixelAt(files[0] ?? "", 50, 200), RED)).toBe(true);
    expect(issues).toEqual([
      {
        where: "/layers/gone",
        message: 'layer "gone" was left out: demo has no template "nothing" (templates/nothing.js)',
      },
      {
        where: "/layers/elsewhere",
        message: 'layer "elsewhere" was left out: skill "other" is not installed',
      },
      { where: "/layers/bad", message: "frame 0: nope" },
      { where: "/layers/bad", message: "frame 1: nope" },
    ]);
  });

  it("gives templates no network and no files outside what the engine allows", async () => {
    const { files, issues } = await render(
      scene([layer({ id: "s", template: "demo/sneaky" })]),
      [0],
    );
    expect(near(await pixelAt(files[0] ?? "", 50, 200), GREY)).toBe(true);
    const text = issues.map((i) => i.message).join("\n");
    expect(text).toContain(`a template tried to load ${pathToFileURL(outside).href}`);
    expect(text).toContain("an image did not load: https://example.com/x.png");
    expect(text).not.toContain("tried to load https://example.com");
  });

  it("renders the same frame identically every time, randomness included", async () => {
    const s = scene([
      layer({ id: "r", template: "demo/random" }),
      layer({ id: "red", template: "vyera/shape", props: leftHalf, z: 1 }),
    ]);
    const a = await render(s, [3, 7]);
    const b = await render(s, [7, 3]);
    const bytes = (f = "") => readFile(f);
    expect((await bytes(a.files[0])).equals(await bytes(b.files[1]))).toBe(true);
    expect((await bytes(a.files[1])).equals(await bytes(b.files[0]))).toBe(true);
    expect((await bytes(a.files[0])).equals(await bytes(a.files[1]))).toBe(false);
  });

  it("applies the camera to the subject only", async () => {
    // White on the second quarter of the width only.
    const band = await makeLavfi(
      path.join(tmp, "band.mp4"),
      "color=c=black:s=216x384,drawbox=x=54:y=0:w=54:h=384:color=white:t=fill",
    );
    const rightHalf = { ...leftHalf, x: 540 };
    const at = (camera: Scene["camera"]) =>
      scene([layer({ id: "red", template: "vyera/shape", props: rightHalf })], {
        source: {
          file: band,
          frames: 30,
          size: [216, 384],
          matte: null,
          keeps: [{ from: 0, to: 30 }],
        },
        camera,
      });
    const still = (await render(at([]), [0])).files[0] ?? "";
    const zoomed =
      (await render(at([{ from: 0, to: 30, move: "punch-in", amount: 2 }]), [0])).files[0] ?? "";
    // Zoomed 2× around the centre, x = 30 shows source x = 69, inside the band.
    expect(near(await pixelAt(still, 30, 200), [0, 0, 0])).toBe(true);
    expect(near(await pixelAt(zoomed, 30, 200), [255, 255, 255])).toBe(true);
    // The layer is not zoomed.
    expect(near(await pixelAt(zoomed, 180, 200), RED)).toBe(true);
    expect(near(await pixelAt(zoomed, 100, 200), [255, 255, 255])).toBe(true);
  });

  it("refuses frames outside the edit", async () => {
    const r = await openSceneRenderer(scene([]), { registry });
    try {
      await expect(r.renderFrame(30, path.join(tmp, "x.png"))).rejects.toThrow(/outside the edit/);
    } finally {
      await r.close();
    }
  });
});
