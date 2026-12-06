import { describe, expect, it } from "vitest";
import type { SceneCamera } from "../compose/scene.js";
import { cameraAt, REST, subjectCrop } from "./camera.js";

const ev = (move: SceneCamera["move"], from: number, to: number, amount: number): SceneCamera => ({
  move,
  from,
  to,
  amount,
});

describe("cameraAt", () => {
  it("rests outside every event", () => {
    const events = [ev("punch-in", 10, 20, 1.2)];
    expect(cameraAt(events, 9, 1080)).toEqual(REST);
    expect(cameraAt(events, 20, 1080)).toEqual(REST);
    expect(cameraAt(events, 10, 1080)).toEqual({ scale: 1.2, x: 0, y: 0 });
  });

  it("eases zooms from end to end", () => {
    const push = [ev("push-in", 0, 11, 1.1)];
    expect(cameraAt(push, 0, 1080).scale).toBe(1);
    expect(cameraAt(push, 10, 1080).scale).toBeCloseTo(1.1);
    expect(cameraAt(push, 5, 1080).scale).toBeCloseTo(1.05);
    const pull = [ev("pull-out", 0, 11, 1.1)];
    expect(cameraAt(pull, 0, 1080).scale).toBeCloseTo(1.1);
    expect(cameraAt(pull, 10, 1080).scale).toBeCloseTo(1);
  });

  it("lets the later of two overlapping events win", () => {
    const events = [ev("punch-in", 0, 30, 1.2), ev("punch-in", 10, 20, 1.5)];
    expect(cameraAt(events, 5, 1080).scale).toBe(1.2);
    expect(cameraAt(events, 15, 1080).scale).toBe(1.5);
  });

  it("shakes the same way every time, decaying, without showing an edge", () => {
    const events = [ev("shake", 0, 10, 1)];
    const a = Array.from({ length: 10 }, (_, f) => cameraAt(events, f, 1080));
    const b = Array.from({ length: 10 }, (_, f) => cameraAt(events, f, 1080));
    expect(a).toEqual(b);
    expect(new Set(a.map((t) => t.x)).size).toBeGreaterThan(5);
    for (const t of a) {
      const margin = ((t.scale - 1) * 1080) / 2;
      expect(Math.abs(t.x)).toBeLessThanOrEqual(margin);
      expect(Math.abs(t.y)).toBeLessThanOrEqual(margin);
    }
    expect(Math.abs(a[9]?.x ?? 1)).toBeLessThan(2);
  });

  it("pans across the zoom margin", () => {
    const left = [ev("pan-left", 0, 11, 1)];
    const start = cameraAt(left, 0, 1080);
    const end = cameraAt(left, 10, 1080);
    expect(start.x).toBeGreaterThan(0);
    expect(end.x).toBeCloseTo(-start.x);
    expect(cameraAt([ev("pan-right", 0, 11, 1)], 0, 1080).x).toBeCloseTo(-start.x);
  });
});

describe("subjectCrop", () => {
  it("fills a portrait frame from a landscape clip, centred", () => {
    expect(subjectCrop([1920, 1080], [1080, 1920], REST)).toEqual({
      scaledW: 3414,
      scaledH: 1920,
      x: 1167,
      y: 0,
    });
  });

  it("zooms around the centre and keeps the window inside the frame", () => {
    const c = subjectCrop([1080, 1920], [1080, 1920], { scale: 1.5, x: 0, y: 0 });
    expect(c).toEqual({ scaledW: 1620, scaledH: 2880, x: 270, y: 480 });
    const far = subjectCrop([1080, 1920], [1080, 1920], { scale: 1.1, x: 5000, y: -5000 });
    expect(far.x).toBe(0);
    expect(far.y).toBe(far.scaledH - 1920);
  });

  it("never zooms out past filling the frame", () => {
    expect(subjectCrop([1080, 1920], [1080, 1920], { scale: 0.5, x: 0, y: 0 })).toEqual({
      scaledW: 1080,
      scaledH: 1920,
      x: 0,
      y: 0,
    });
  });
});
