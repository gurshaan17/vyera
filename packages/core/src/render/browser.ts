/**
 * Driving Chrome (spec §8, §9): one browser per render, one page per pass. A page renders a
 * frame when asked (`renderFrame(n)`, a virtual clock) and is captured straight from the
 * compositor. Pages get no network: every request that is not an allowed local file is
 * refused and recorded.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import puppeteer, { type Browser, type CDPSession } from "puppeteer-core";
import { type Chrome, ensureChrome } from "../runtime/chrome.js";
import type { FrameError, FrameExtras } from "./page-runtime.js";

const CHROME_FLAGS = [
  "--disable-gpu",
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
  "--hide-scrollbars",
  "--mute-audio",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--no-first-run",
  "--no-default-browser-check",
];

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
}

/** Which local files a page may load. */
export class FileAllowList {
  private readonly files = new Set<string>();
  private readonly dirs: string[] = [];

  file(p: string): this {
    this.files.add(path.resolve(p));
    return this;
  }

  dir(p: string): this {
    this.dirs.push(path.resolve(p) + path.sep);
    return this;
  }

  allows(p: string): boolean {
    const r = path.resolve(p);
    return this.files.has(r) || this.dirs.some((d) => r.startsWith(d));
  }
}

export interface RenderBrowser {
  readonly chrome: Chrome;
  /** A scratch folder for pages and frames, removed on close. */
  readonly workDir: string;
  /** Requests refused so far, for reporting. */
  readonly blocked: string[];
  openPage(opts: OpenPageOptions): Promise<RenderPage>;
  close(): Promise<void>;
}

export interface OpenPageOptions {
  name: string;
  html: string;
  /** Output size in pixels. */
  size: [number, number];
  /** Capture with an alpha channel. */
  transparent: boolean;
  allow: FileAllowList;
}

export interface RenderPage {
  /** Load errors from the page's scripts (a template that failed to define itself). */
  readonly loadErrors: string[];
  /** Render frame `n` and capture it as PNG. */
  render(frame: number, extras?: FrameExtras): Promise<{ png: Buffer; errors: FrameError[] }>;
  /** Capture what is on the page now, without rendering a frame. */
  capture(format: "png" | "jpeg", quality?: number): Promise<Buffer>;
  close(): Promise<void>;
}

export async function launchBrowser(opts: { chrome?: Chrome } = {}): Promise<RenderBrowser> {
  const chrome = opts.chrome ?? (await ensureChrome());
  const workDir = await mkdtemp(path.join(os.tmpdir(), "vyera-render-"));
  let browser: Browser;
  try {
    browser = await puppeteer.launch({
      executablePath: chrome.path,
      headless: chrome.kind === "headless-shell" ? "shell" : true,
      // The compositor flag makes a capture wait for a fully drawn frame. The headless shell
      // (the spike's renderer) honours it; full Chrome in headless mode can stall a capture
      // waiting for a frame that never comes, so it is left out there.
      args:
        chrome.kind === "headless-shell"
          ? [...CHROME_FLAGS, "--run-all-compositor-stages-before-draw"]
          : CHROME_FLAGS,
      // A stuck capture fails the render instead of hanging it.
      protocolTimeout: 60_000,
      userDataDir: path.join(workDir, "profile"),
    });
  } catch (e) {
    await rm(workDir, { recursive: true, force: true });
    throw new RenderError(`Chrome did not start (${chrome.path}): ${(e as Error).message}`);
  }
  const blocked: string[] = [];

  return {
    chrome,
    workDir,
    blocked,
    async openPage({ name, html, size, transparent, allow }) {
      const file = path.join(workDir, `${name}.html`);
      await writeFile(file, html);
      allow.file(file);
      // Full Chrome puts extra pages in background tabs of one window and may stop drawing
      // them, so a capture there can wait forever; each page gets a window of its own. The
      // headless shell has no windows and draws every page.
      const page = await browser.newPage(
        chrome.kind === "headless-shell" ? {} : { type: "window" },
      );
      await page.setViewport({ width: size[0], height: size[1], deviceScaleFactor: 1 });
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const url = req.url();
        let ok = url.startsWith("data:");
        if (url.startsWith("file:")) {
          try {
            ok = allow.allows(fileURLToPath(url));
          } catch {
            ok = false;
          }
        }
        if (ok) void req.continue();
        else {
          blocked.push(url);
          void req.abort("blockedbyclient");
        }
      });
      const client: CDPSession = await page.createCDPSession();
      if (transparent) {
        await client.send("Emulation.setDefaultBackgroundColorOverride", {
          color: { r: 0, g: 0, b: 0, a: 0 },
        });
      }
      await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
      const loadErrors = await page.evaluate(
        () => (globalThis as unknown as { __VYERA_LOAD_ERRORS__: string[] }).__VYERA_LOAD_ERRORS__,
      );

      const capture = async (format: "png" | "jpeg", quality?: number) => {
        const { data } = await client.send("Page.captureScreenshot", {
          format,
          ...(quality !== undefined ? { quality } : {}),
          fromSurface: true,
          captureBeyondViewport: false,
        });
        return Buffer.from(data, "base64");
      };
      return {
        loadErrors,
        async render(frame, extras = {}) {
          const errors = await page.evaluate(
            (n, x) =>
              (
                globalThis as unknown as {
                  renderFrame(n: number, x: FrameExtras): Promise<FrameError[]>;
                }
              ).renderFrame(n, x),
            frame,
            extras,
          );
          return { png: await capture("png"), errors };
        },
        capture,
        async close() {
          await page.close();
        },
      };
    },
    async close() {
      await browser.close().catch(() => {});
      await rm(workDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
