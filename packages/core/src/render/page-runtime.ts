/**
 * The code that runs inside the render page (spec §8). `pageRuntime` is never called in Node:
 * `page.ts` embeds its source, so it must be self-contained (no imports, no outside names).
 *
 * The template contract, for skill authors. `templates/<component>.js` in a skill calls
 *
 *   Vyera.define("<component>", { render(frame, props, theme, ctx) { return "<div>…</div>"; } });
 *
 * and returns markup for one frame. `frame` counts from 0 at the layer's start; `ctx` has
 * `frame` (on the whole timeline), `from`, `to`, `duration`, `fps`, `width` (always 1080),
 * `height`, `words`, `captions`, `layer` and, for video layers, `video`. Coordinates are CSS
 * pixels in a frame 1080 wide; the engine scales to the output size. Templates must be pure:
 * the same frame always gives the same markup. There are no timers, `Date` is frozen,
 * `Math.random` is seeded per frame, and CSS animations and transitions are switched off.
 * Templates get a skill asset's address from `Vyera.asset("asset:<skill>/<path>")`, and can fit
 * text with `Vyera.measure(text, typeStyle, size)`, its width in the theme's font. An optional
 * `templates/<component>.css` is added to the page, with each `asset:<skill>/<path>` in it
 * replaced by the asset's address (for fonts, say).
 */

/** Minimal shapes of the DOM this file touches; the package is built without DOM types. */
interface PageElement {
  innerHTML: string;
  style: { cssText: string };
  querySelectorAll(selector: string): ArrayLike<{ decode(): Promise<void>; src: string }>;
}
interface PageWindow {
  __VYERA__: PageData;
  __VYERA_LOAD_ERRORS__: string[];
  Vyera: unknown;
  renderFrame(frame: number, extras: FrameExtras): Promise<FrameError[]>;
}
declare const window: PageWindow;
interface Canvas2D {
  font: string;
  measureText(text: string): { width: number };
}
declare const document: {
  getElementById(id: string): PageElement | null;
  createElement(tag: "canvas"): { getContext(kind: "2d"): Canvas2D | null };
  fonts: { ready: Promise<unknown>; load(font: string): Promise<unknown> };
};

export interface PageLayer {
  id: string;
  template: string;
  from: number;
  to: number;
  props: { [key: string]: unknown };
}

export interface PageData {
  size: [number, number];
  fps: [number, number];
  frames: number;
  theme: { [key: string]: unknown };
  words: unknown[];
  captions: unknown[] | null;
  /**
   * Layers behind the subject, in stacking order, drawn on the left half of the page on a
   * transparent stage (they go over the clip, under the cut-out subject); null when nothing
   * sits behind the subject (no matte).
   */
  bg: PageLayer[] | null;
  /** Layers in front of the subject, on a transparent stage (the right half, or all of it). */
  fg: PageLayer[];
  /** Colour under everything; shows only where nothing else is drawn. */
  background: string;
  /** `asset:<skill>/<path>` → file URL. */
  assets: { [ref: string]: string };
}

export interface FrameExtras {
  /** Layer id → file URL of the video frame to show. */
  video?: { [layer: string]: string };
}

export interface FrameError {
  layer: string;
  message: string;
}

type Obj = { [key: string]: unknown };

export function pageRuntime(): void {
  const data = window.__VYERA__;
  const W = 1080;
  const scale = data.size[0] / W;
  const H = data.size[1] / scale;
  // One stage per pass, each scaled from the 1080-wide frame to the output size.
  const stageAt = (id: string, left: number, background: string) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`the render page has no ${id} stage`);
    el.style.cssText = `position:absolute;left:${left}px;top:0;width:${W}px;height:${H}px;overflow:hidden;background:${background};transform:scale(${scale});transform-origin:0 0`;
    return el;
  };
  const stages = data.bg
    ? [
        { el: stageAt("bg", 0, "transparent"), layers: data.bg },
        { el: stageAt("fg", data.size[0], "transparent"), layers: data.fg },
      ]
    : [{ el: stageAt("fg", 0, "transparent"), layers: data.fg }];

  const theme = data.theme;
  // Load every theme font up front: a face is only fetched once text uses it, which could be
  // after the first frame is captured.
  const fontsLoaded = Promise.all(
    Object.keys((theme.fonts ?? {}) as object).map((family) =>
      document.fonts.load(`64px '${family.replace(/[^A-Za-z0-9 _-]/g, "")}'`).catch(() => null),
    ),
  );
  const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
  const palette = (isObj(theme.palette) ? theme.palette : {}) as { [k: string]: string };
  const typography = (isObj(theme.typography) ? theme.typography : {}) as { [k: string]: Obj };

  const ESC: { [c: string]: string } = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c] ?? c);
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const ease = {
    linear: (t: number) => clamp(t),
    in: (t: number) => clamp(t) ** 3,
    out: (t: number) => 1 - (1 - clamp(t)) ** 3,
    inOut: (t: number) => {
      const x = clamp(t);
      return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
    },
  };
  /** `palette:<name>` or a CSS colour. */
  const colour = (v: unknown, fallback: string): string => {
    if (typeof v !== "string" || v === "") return fallback;
    return v.startsWith("palette:") ? (palette[v.slice(8)] ?? fallback) : v;
  };
  const CASE: { [c: string]: string } = {
    upper: "uppercase",
    lower: "lowercase",
    title: "capitalize",
    "as-is": "none",
  };
  /**
   * CSS for a theme type style, with defaults for anything it leaves out. It goes inside
   * `style="…"` attributes, so it never contains a double quote.
   */
  const type = (name: string, defaults: Obj = {}): string => {
    const t = { ...defaults, ...(typography[name] ?? {}) };
    const family =
      typeof t.family === "string"
        ? `'${t.family.replace(/["'<>&;]/g, "")}', system-ui, 'Helvetica Neue', Arial, sans-serif`
        : "system-ui, 'Helvetica Neue', Arial, sans-serif";
    return [
      `font-family:${family}`,
      `font-weight:${num(t.weight, 700)}`,
      `font-size:${num(t.size, 64)}px`,
      `line-height:${num(t.lineHeight, 1.15)}`,
      `letter-spacing:${num(t.letterSpacing, 0)}px`,
      `text-transform:${CASE[String(t.case)] ?? "none"}`,
    ].join(";");
  };
  const asset = (ref: string) => data.assets[ref] ?? "";
  /**
   * Width in pixels of `text` set in theme type style `name` at `size` pixels, with its case and
   * letter spacing; for fitting text. Theme fonts are loaded before any template renders, so
   * the answer is the same every frame.
   */
  const pen = document.createElement("canvas").getContext("2d");
  const measure = (text: unknown, name: string, size: number): number => {
    const t = typography[name] ?? {};
    let s = String(text ?? "");
    if (t.case === "upper") s = s.toUpperCase();
    else if (t.case === "lower") s = s.toLowerCase();
    if (!pen) return s.length * size * 0.6;
    const family = typeof t.family === "string" ? `'${t.family.replace(/["'<>&;]/g, "")}', ` : "";
    pen.font = `${num(t.weight, 700)} ${size}px ${family}system-ui, sans-serif`;
    return pen.measureText(s).width + Math.max(0, s.length - 1) * num(t.letterSpacing, 0);
  };
  const helpers = {
    esc,
    num,
    clamp,
    lerp,
    ease,
    colour,
    type,
    asset,
    measure,
    width: W,
    height: H,
  };

  interface Ctx {
    frame: number;
    from: number;
    to: number;
    duration: number;
    fps: [number, number];
    width: number;
    height: number;
    words: unknown[];
    captions: unknown[] | null;
    layer: string;
    video?: string;
  }
  interface Template {
    render(frame: number, props: Obj, theme: Obj, ctx: Ctx): unknown;
  }
  const templates = new Map<string, Template>();
  const scope = (skill: string) => ({
    ...helpers,
    define(name: string, def: Template) {
      if (!def || typeof def.render !== "function") {
        throw new Error(`${skill}/${name}: a template needs a render(frame, props, theme, ctx)`);
      }
      templates.set(`${skill}/${name}`, def);
    },
  });
  window.Vyera = { ...helpers, scope };

  // Built-in layer primitives (spec §6.6).
  const vyera = scope("vyera");
  const styleName = (v: unknown, d: string) =>
    typeof v === "string" && v.startsWith("theme:") ? v.slice(6) : d;

  vyera.define("text", {
    render(_f, p, _th, ctx) {
      const name = styleName(p.style, "title");
      return `<div style="position:absolute;left:90px;right:90px;top:${(ctx.height * 0.14).toFixed(1)}px;text-align:center;color:${colour(palette.text, "#FFFFFF")};${type(name, { size: 96, weight: 800 })}">${esc(p.text)}</div>`;
    },
  });

  interface Word {
    from: number;
    to: number;
    text: string;
    emphasis?: number;
  }
  interface Line {
    from: number;
    to: number;
    words: Word[];
  }
  vyera.define("captions", {
    render(_f, p, th, ctx) {
      const line = (ctx.captions as Line[] | null)?.find(
        (l) => ctx.frame >= l.from && ctx.frame < l.to,
      );
      if (!line) return "";
      const key = styleName(p.style, "captions");
      const c = (isObj(th[key]) ? th[key] : {}) as Obj;
      const base = colour(c.color, colour(palette.text, "#FFFFFF"));
      const active = colour(c.activeColor, colour(palette.accent, "#FFD400"));
      const pop = num(c.pop, 1.08);
      const upcoming = num(c.upcomingOpacity, 1);
      const stroke = num(c.stroke, 0);
      const shadow = c.shadow === false ? "" : "text-shadow:0 4px 16px rgba(0,0,0,0.55);";
      const bg = typeof c.background === "string" ? colour(c.background, "") : "";
      const words = line.words
        .map((w) => {
          const speaking = ctx.frame >= w.from && ctx.frame < w.to;
          const spoken = ctx.frame >= w.from;
          const hot = speaking || (w.emphasis ?? 0) > 0;
          return `<span style="display:inline-block;margin:0 0.12em;color:${hot ? active : base};opacity:${spoken ? 1 : upcoming};transform:scale(${speaking ? pop : 1})">${esc(w.text)}</span>`;
        })
        .join(" ");
      return `<div style="position:absolute;left:60px;right:60px;top:${(num(c.y, 0.72) * ctx.height).toFixed(1)}px;transform:translateY(-50%);text-align:center;${shadow}${stroke ? `-webkit-text-stroke:${stroke}px ${colour(c.strokeColor, "#000000")};paint-order:stroke fill;` : ""}${type(key, { size: 80, weight: 800 })}"><span style="${bg ? `background:${bg};padding:0.1em 0.3em;border-radius:0.2em;box-decoration-break:clone;-webkit-box-decoration-break:clone;` : ""}">${words}</span></div>`;
    },
  });

  const media = (src: unknown, fit: unknown) =>
    src
      ? `<img src="${esc(src)}" style="position:absolute;left:0;top:0;width:100%;height:100%;object-fit:${esc(fit ?? "cover")}">`
      : "";
  vyera.define("image", { render: (_f, p) => media(p.src, p.fit) });
  vyera.define("video", { render: (_f, p, _th, ctx) => media(ctx.video, p.fit) });

  vyera.define("shape", {
    render(_f, p, _th, ctx) {
      const fill = colour(p.fill, colour(palette.accent, "#FFFFFF"));
      const strokeAttrs = `stroke="${esc(colour(p.stroke, "none"))}" stroke-width="${num(p.strokeWidth, 0)}"`;
      const x = num(p.x, 0);
      const y = num(p.y, 0);
      const w = num(p.w, ctx.width);
      const h = num(p.h, ctx.height);
      let body: string;
      if (p.shape === "ellipse") {
        body = `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${esc(fill)}" ${strokeAttrs}/>`;
      } else if (p.shape === "line") {
        body = `<line x1="${num(p.x1, x)}" y1="${num(p.y1, y)}" x2="${num(p.x2, x + w)}" y2="${num(p.y2, y + h)}" stroke="${esc(colour(p.stroke, fill))}" stroke-width="${num(p.strokeWidth, 8)}" stroke-linecap="round"/>`;
      } else {
        const r = num(p.radius, 0);
        body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${esc(fill)}" ${strokeAttrs}/>`;
      }
      return `<svg width="${ctx.width}" height="${ctx.height}" viewBox="0 0 ${ctx.width} ${ctx.height}" style="position:absolute;left:0;top:0;opacity:${clamp(num(p.opacity, 1))}">${body}</svg>`;
    },
  });

  // Determinism: no clock, and randomness that depends only on the frame.
  const frozen = 0;
  Date.now = () => frozen;
  let seed = 1;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  window.renderFrame = async (frame, extras) => {
    await fontsLoaded;
    seed = frame + 1;
    const errors: FrameError[] = [];
    const images: { decode(): Promise<void>; src: string }[] = [];
    for (const stage of stages) {
      let html = "";
      for (const l of stage.layers) {
        if (frame < l.from || frame >= l.to) continue;
        const t = templates.get(l.template);
        if (!t) {
          errors.push({ layer: l.id, message: `there is no template ${l.template}` });
          continue;
        }
        const ctx: Ctx = {
          frame,
          from: l.from,
          to: l.to,
          duration: l.to - l.from,
          fps: data.fps,
          width: W,
          height: H,
          words: data.words,
          captions: data.captions,
          layer: l.id,
        };
        const video = extras.video?.[l.id];
        if (video) ctx.video = video;
        try {
          const out = t.render(frame - l.from, l.props, theme, ctx);
          html += `<div class="vy-layer" data-layer="${esc(l.id)}">${typeof out === "string" ? out : ""}</div>`;
        } catch (e) {
          errors.push({ layer: l.id, message: (e as Error)?.message ?? String(e) });
        }
      }
      stage.el.innerHTML = html;
      images.push(...Array.from(stage.el.querySelectorAll("img")));
    }
    await Promise.all(
      images.map((img) =>
        img.decode().catch(() => {
          errors.push({ layer: "", message: `an image did not load: ${img.src}` });
        }),
      ),
    );
    await document.fonts.ready;
    return errors;
  };
}
