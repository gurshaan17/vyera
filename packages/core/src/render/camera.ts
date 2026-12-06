/**
 * Camera moves on the subject (spec §6.2). Pure: the transform at a frame depends only on the
 * scene's camera events, so any frame can be rendered alone and every run gives the same one.
 *
 * Moves apply to the subject (and its matte), not to the graphics layers. Each event acts
 * during its own `[from, to)` and the frame returns to rest after it; where events overlap,
 * the one that started last wins.
 *
 *   punch-in   zoom to `amount` for the whole event (a hard cut in and out)
 *   push-in    ease from 1 to `amount`
 *   pull-out   ease from `amount` to 1
 *   shake      a decaying jitter, `amount` sets its strength (1 ≈ 12 px at 1080 wide)
 *   pan-left   drift right to left across a slight zoom, `amount` sets the distance
 *   pan-right  the same, left to right
 */
import type { SceneCamera } from "../compose/scene.js";

export interface CameraTransform {
  /** Zoom on top of filling the frame; 1 is none. */
  scale: number;
  /** Offset of the subject, in output pixels; positive moves it right / down. */
  x: number;
  y: number;
}

export const REST: CameraTransform = { scale: 1, x: 0, y: 0 };

/** Ease in-out cubic on [0, 1]. */
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Deterministic noise in [-1, 1] for an integer and a channel. */
function noise(n: number, channel: number): number {
  let h = Math.imul(n ^ (channel * 0x9e3779b9), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/** The subject transform at timeline `frame`, for an output `width` pixels wide. */
export function cameraAt(
  events: readonly SceneCamera[],
  frame: number,
  width: number,
): CameraTransform {
  let active: SceneCamera | undefined;
  for (const e of events) if (frame >= e.from && frame < e.to) active = e;
  if (!active) return REST;
  const span = Math.max(1, active.to - active.from - 1);
  const t = Math.min(1, (frame - active.from) / span);
  const u = width / 1080;
  switch (active.move) {
    case "punch-in":
      return { scale: active.amount, x: 0, y: 0 };
    case "push-in":
      return { scale: 1 + (active.amount - 1) * ease(t), x: 0, y: 0 };
    case "pull-out":
      return { scale: active.amount - (active.amount - 1) * ease(t), x: 0, y: 0 };
    case "shake": {
      const strength = 12 * u * active.amount * (1 - t);
      // Zoom in just enough that the jitter never shows an edge.
      const scale = 1 + (2 * 12 * active.amount) / 1080;
      const n = frame - active.from;
      return { scale, x: noise(n, 1) * strength, y: noise(n, 2) * strength };
    }
    case "pan-left":
    case "pan-right": {
      const scale = 1 + 0.08 * active.amount;
      const reach = ((scale - 1) * width) / 2;
      const dir = active.move === "pan-left" ? -1 : 1;
      return { scale, x: dir * reach * (2 * ease(t) - 1), y: 0 };
    }
  }
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/**
 * How the subject is placed (spec §8), in two steps that every render mode shares, so a still
 * is exactly the frame the final render shows:
 *
 *   1. fill: scale the source to cover the output frame and cut the centre (`baseFill`);
 *   2. camera: cut a window from that frame and scale it back up to the output (`cameraWindow`).
 *
 * The final render drives step 2 per frame with ffmpeg's sendcmd (`cameraCommands`); stills
 * use the same numbers as a plain crop.
 */
export interface BaseFill {
  /** Size the source is scaled to before its centre is cut out. */
  scaledW: number;
  scaledH: number;
}

/** Scale that makes a `source` frame cover an `output` frame. */
export function baseFill(
  source: readonly [number, number],
  output: readonly [number, number],
): BaseFill {
  const [sw, sh] = source;
  const [ow, oh] = output;
  const k = Math.max(ow / sw, oh / sh);
  return {
    scaledW: Math.max(even(sw * k), ow + (ow % 2)),
    scaledH: Math.max(even(sh * k), oh + (oh % 2)),
  };
}

/** A window of the filled frame: integer pixels, never leaving it. */
export interface CameraWindow {
  w: number;
  h: number;
  x: number;
  y: number;
}

export function cameraWindow(
  output: readonly [number, number],
  cam: CameraTransform,
): CameraWindow {
  const [ow, oh] = output;
  const s = Math.max(1, cam.scale);
  if (s === 1 && cam.x === 0 && cam.y === 0) return { w: ow, h: oh, x: 0, y: 0 };
  const w = Math.min(ow, even(ow / s));
  const h = Math.min(oh, even(oh / s));
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
  // Moving the subject right by x output pixels moves the window left by x / s.
  return {
    w,
    h,
    x: clamp((ow - w) / 2 - cam.x / s, ow - w),
    y: clamp((oh - h) / 2 - cam.y / s, oh - h),
  };
}

/**
 * ffmpeg `sendcmd` lines that set the `crop` filters named in `targets` (`crop@<name>`) to the
 * window of every frame where it changes. Each takes effect half a frame before its frame, so
 * rounding in timestamps never lands it a frame late.
 */
export function cameraCommands(
  events: readonly SceneCamera[],
  frames: number,
  fps: readonly [number, number],
  output: readonly [number, number],
  targets: readonly string[] = ["camera"],
): string {
  const lines: string[] = [];
  let last = "";
  const changes = new Set<number>([0]);
  for (const e of events) {
    for (let f = e.from; f <= Math.min(e.to, frames - 1); f++) changes.add(f);
  }
  for (const f of [...changes].sort((a, b) => a - b)) {
    if (f >= frames) continue;
    const win = cameraWindow(output, cameraAt(events, f, output[0]));
    const key = `${win.w}:${win.h}:${win.x}:${win.y}`;
    if (key === last) continue;
    last = key;
    const t = Math.max(0, ((f - 0.5) * fps[1]) / fps[0]).toFixed(6);
    const cmds = targets.flatMap((name) =>
      (["w", "h", "x", "y"] as const).map((k) => `[enter] crop@${name} ${k} ${win[k]}`),
    );
    lines.push(`${t} ${cmds.join(", ")};`);
  }
  return `${lines.join("\n")}\n`;
}
