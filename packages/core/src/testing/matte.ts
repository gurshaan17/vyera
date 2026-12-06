/** A stand-in matting model for tests: alpha is the pixel's brightness. Not part of the build. */
import type { AnalyserName } from "@vyera/schema";
import { createMatteAnalyser, type Matter } from "../analysis/matte.js";
import { ANALYSERS, type Registry } from "../analysis/planner.js";
import type { Analyser } from "../analysis/types.js";

export const brightnessMatter: Matter = {
  id: "brightness",
  sha256: "0".repeat(64),
  license: "CC0-1.0",
  async infer(rgb, w, h) {
    const a = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) {
      const sum = (rgb[i * 3] as number) + (rgb[i * 3 + 1] as number) + (rgb[i * 3 + 2] as number);
      a[i] = sum / 765;
    }
    return a;
  },
  close: async () => {},
};

/** The engine's analysers with `matte` using the stand-in model. */
export function analysersWithBrightnessMatte(): Registry {
  const registry = new Map<AnalyserName, Analyser>(ANALYSERS);
  registry.set(
    "matte",
    createMatteAnalyser(async () => brightnessMatter, brightnessMatter) as Analyser,
  );
  return registry;
}
