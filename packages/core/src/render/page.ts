/**
 * The HTML page one render pass runs in. Everything is inlined (data, runtime, skill templates)
 * so the page needs nothing but the image and font files the engine allows (spec §9).
 */
import { type PageData, pageRuntime } from "./page-runtime.js";

export interface PageTemplate {
  /** `skill/component`. */
  ref: string;
  code: string;
  css: string;
}

export interface PageOptions {
  data: PageData;
  templates: readonly PageTemplate[];
}

/** Page size: one output frame wide, or two when there is a background pass beside the front. */
export function pageSize(data: Pick<PageData, "size" | "bg">): [number, number] {
  return [data.size[0] * (data.bg ? 2 : 1), data.size[1]];
}

/** JSON that is safe inside a `<script>` element. */
const scriptJson = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/** Text that would end the element it is inlined into. */
export const closesScript = (code: string) => /<\/script/i.test(code);
export const closesStyle = (css: string) => /<\/style/i.test(css);

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src file: data:",
  "font-src file: data:",
].join("; ");

export function buildPage({ data, templates }: PageOptions): string {
  const [w, h] = pageSize(data);
  for (const t of templates) {
    if (closesScript(t.code) || closesStyle(t.css)) {
      throw new Error(`template ${t.ref} contains a closing script or style tag`);
    }
  }
  // The theme's fonts, by the address the engine resolved for each file.
  const fonts = (data.theme.fonts ?? {}) as { [family: string]: unknown };
  const fontFaces = Object.entries(fonts)
    .map(([family, ref]) => {
      const url = typeof ref === "string" ? data.assets[ref] : undefined;
      if (!url) return "";
      const name = family.replace(/[^A-Za-z0-9 _-]/g, "");
      return `@font-face { font-family: '${name}'; src: url("${encodeURI(decodeURI(url))}"); font-display: block; }`;
    })
    .filter(Boolean)
    .join("\n");
  const css = templates
    .filter((t) => t.css.trim())
    .map((t) => `/* ${t.ref} */\n${t.css}`)
    .join("\n");
  const scripts = templates
    .map((t) => {
      const skill = t.ref.slice(0, t.ref.indexOf("/"));
      return `<script>/* ${t.ref} */\n(function (Vyera) {\n${t.code}\n})(window.Vyera.scope(${scriptJson(skill)}));</script>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: transparent; }
body { font-family: system-ui, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent; }
.vy-layer { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: hidden; }
${fontFaces}
${css}
</style>
</head>
<body>
<div id="bg"></div><div id="fg"></div>
<script>
window.__VYERA_LOAD_ERRORS__ = [];
window.addEventListener("error", function (e) { window.__VYERA_LOAD_ERRORS__.push(String(e.message)); });
window.__VYERA__ = ${scriptJson(data)};
var __name = function (f) { return f; };
(${pageRuntime.toString()})();
</script>
${scripts}
</body>
</html>
`;
}
