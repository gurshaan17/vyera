/**
 * Render pipeline spike (SPEC §14): 30 s of 1080×1920 @ 30 fps, three animated layers plus a
 * subject composite, measured end to end, then checked frame-exact across two runs.
 *
 * Pipeline (custom Chromium, SPEC §8):
 *   1. Headless Chromium, virtual clock: renderFrame(n) then capture. Two passes:
 *      bg (opaque: background + backdrop word) and fg (transparent: captions).
 *      Each pass is split across workers; each worker pipes PNGs into an FFV1 segment.
 *   2. Segments are joined (stream copy).
 *   3. ffmpeg composites bg · (subject + matte) · fg and encodes H.264 + AAC.
 *
 * Usage: node render/run.ts [--workers 3] [--runs 2] [--frames 900] [--subject f --matte f]
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import puppeteer, { type Browser } from "puppeteer-core";
import {
  ensureDir,
  fixture,
  fmt,
  frameHashes,
  hardware,
  OUT,
  run,
  SPIKES_DIR,
} from "../lib/common.ts";

const { values: args } = parseArgs({
  options: {
    workers: { type: "string", default: "3" },
    "browser-per-worker": { type: "boolean", default: false },
    capture: { type: "string", default: "png" },
    runs: { type: "string", default: "2" },
    frames: { type: "string", default: "900" },
    subject: { type: "string" },
    matte: { type: "string" },
    out: { type: "string", default: path.join(OUT, "render") },
  },
});
const WORKERS = Number(args.workers);
const BROWSER_PER_WORKER = args["browser-per-worker"];
const CAPTURE = args.capture as "png" | "jpeg" | "webp";
const RUNS = Number(args.runs);
const FRAMES = Number(args.frames);
const SUBJECT = args.subject ?? fixture("subject.mp4");
const MATTE = args.matte ?? fixture("matte.mkv");
const SCENE = `file://${path.join(SPIKES_DIR, "render", "scene.html")}`;

/** chrome-headless-shell (BSD-licensed Chromium build) from the puppeteer cache, or CHROME_PATH. */
function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(os.homedir(), ".cache", "puppeteer", "chrome-headless-shell");
  for (const dir of existsSync(base) ? readdirSync(base) : []) {
    const p = path.join(base, dir, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
    if (existsSync(p)) return p;
  }
  throw new Error(
    "chrome-headless-shell not found: run `npx @puppeteer/browsers install chrome-headless-shell@stable` or set CHROME_PATH",
  );
}

const CHROME_FLAGS = [
  "--headless=new",
  "--disable-gpu",
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
  "--hide-scrollbars",
  "--mute-audio",
  "--run-all-compositor-stages-before-draw",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--no-first-run",
];

type Pass = "bg" | "fg";

async function renderChunk(
  browser: Browser,
  pass: Pass,
  from: number,
  to: number,
  outFile: string,
): Promise<number> {
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
  // Templates get no network (SPEC §9): anything that is not the scene file is refused.
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    if (req.url().startsWith("file://") || req.url().startsWith("data:")) void req.continue();
    else void req.abort("blockedbyclient");
  });
  const client = await page.createCDPSession();
  if (pass === "fg") {
    await client.send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });
  }
  await page.goto(`${SCENE}?pass=${pass}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);

  const ff = spawn(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      "30",
      "-c:v",
      pass === "fg" || CAPTURE === "png" ? "png" : CAPTURE === "jpeg" ? "mjpeg" : "webp",
      "-i",
      "-",
      "-c:v",
      "ffv1",
      "-pix_fmt",
      pass === "fg" ? "bgra" : "bgr0",
      "-slices",
      "4",
      outFile,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = new Promise<void>((resolve, reject) => {
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

  let captureMs = 0;
  for (let f = from; f < to; f++) {
    await page.evaluate(
      (n) => (window as unknown as { renderFrame(n: number): number }).renderFrame(n),
      f,
    );
    const t = performance.now();
    const { data } = await client.send("Page.captureScreenshot", {
      // The fg pass needs alpha, so it is always PNG.
      format: pass === "fg" ? "png" : CAPTURE,
      ...(pass === "bg" && CAPTURE !== "png" ? { quality: 95 } : {}),
      optimizeForSpeed: true,
      fromSurface: true,
    });
    captureMs += performance.now() - t;
    const buf = Buffer.from(data, "base64");
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await done;
  await page.close();
  return captureMs;
}

async function concat(segments: string[], outFile: string): Promise<void> {
  const list = `${outFile}.txt`;
  writeFileSync(list, segments.map((s) => `file '${s}'`).join("\n"));
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-c",
    "copy",
    outFile,
  ]);
  rmSync(list);
  for (const s of segments) rmSync(s);
}

interface RunReport {
  totalS: number;
  passesS: number;
  compositeS: number;
  captureMsPerFrame: number;
  output: string;
}

async function renderOnce(label: string): Promise<RunReport> {
  const dir = ensureDir(path.join(args.out, label));
  const t0 = performance.now();
  const launch = () =>
    puppeteer.launch({ executablePath: chromePath(), headless: "shell", args: CHROME_FLAGS });
  const shared = BROWSER_PER_WORKER ? null : await launch();
  const browsers: Browser[] = shared ? [shared] : [];

  // Split each pass across workers; both passes render concurrently.
  const chunk = Math.ceil(FRAMES / WORKERS);
  const jobs: Promise<number>[] = [];
  const segments: Record<Pass, string[]> = { bg: [], fg: [] };
  for (const pass of ["bg", "fg"] as Pass[]) {
    for (let w = 0; w < WORKERS; w++) {
      const from = w * chunk;
      const to = Math.min(FRAMES, from + chunk);
      if (from >= to) continue;
      const seg = path.join(dir, `${pass}-${w}.mkv`);
      segments[pass].push(seg);
      const browser = shared ?? (await launch());
      if (!shared) browsers.push(browser);
      jobs.push(renderChunk(browser, pass, from, to, seg));
    }
  }
  const captureMs = (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
  await Promise.all(browsers.map((b) => b.close()));
  await concat(segments.bg, path.join(dir, "bg.mkv"));
  await concat(segments.fg, path.join(dir, "fg.mkv"));
  const t1 = performance.now();

  const output = path.join(dir, "final.mp4");
  await run("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    path.join(dir, "bg.mkv"),
    "-i",
    SUBJECT,
    "-i",
    MATTE,
    "-i",
    path.join(dir, "fg.mkv"),
    "-filter_complex",
    // Subject is scaled into the frame, matte becomes its alpha, then bg · subject · fg.
    "[1:v]scale=1080:1920,format=rgba[s];[2:v]scale=1080:1920,format=gray[m];" +
      "[s][m]alphamerge[sa];[0:v][sa]overlay=format=auto[b];[b][3:v]overlay=format=auto,format=yuv420p[v]",
    "-map",
    "[v]",
    "-map",
    "1:a?",
    "-frames:v",
    String(FRAMES),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    output,
  ]);
  const t2 = performance.now();
  return {
    totalS: (t2 - t0) / 1000,
    passesS: (t1 - t0) / 1000,
    compositeS: (t2 - t1) / 1000,
    captureMsPerFrame: captureMs / (FRAMES * 2),
    output,
  };
}

const hw = await hardware();
console.log(JSON.stringify(hw, null, 2));
console.log(
  `frames=${FRAMES} workers/pass=${WORKERS} browser-per-worker=${BROWSER_PER_WORKER} capture=${CAPTURE} runs=${RUNS}`,
);

const reports: RunReport[] = [];
for (let i = 0; i < RUNS; i++) {
  const r = await renderOnce(`run-${i + 1}`);
  reports.push(r);
  console.log(
    `run ${i + 1}: total ${fmt(r.totalS)} s (passes ${fmt(r.passesS)} s, composite ${fmt(r.compositeS)} s), ` +
      `capture ${fmt(r.captureMsPerFrame)} ms/frame`,
  );
}

if (reports.length >= 2) {
  const [a, b] = await Promise.all(reports.slice(0, 2).map((r) => frameHashes(r.output)));
  const passes = await Promise.all(
    ["bg", "fg"].flatMap((p) =>
      [1, 2].map((i) => frameHashes(path.join(args.out, `run-${i}`, `${p}.mkv`))),
    ),
  );
  const diff = (x: string[] = [], y: string[] = []) =>
    x.length !== y.length ? Math.max(x.length, y.length) : x.filter((h, i) => h !== y[i]).length;
  console.log(
    `frame-exact: final ${a?.length ?? 0} frames, ${diff(a, b)} differ; ` +
      `bg pass ${diff(passes[0], passes[1])} differ; fg pass ${diff(passes[2], passes[3])} differ`,
  );
}
writeFileSync(
  path.join(args.out, "report.json"),
  `${JSON.stringify({ hardware: hw, frames: FRAMES, workers: WORKERS, browserPerWorker: BROWSER_PER_WORKER, capture: CAPTURE, runs: reports }, null, 2)}\n`,
);
