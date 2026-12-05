import { describe, expect, it } from "vitest";
import { doctor } from "./index.js";

describe("doctor", () => {
  it("reports node, ffmpeg and ffprobe checks", () => {
    const report = doctor();
    expect(report.checks.map((c) => c.id)).toEqual(["node", "ffmpeg", "ffprobe"]);
    expect(report.checks.find((c) => c.id === "node")?.status).toBe("ok");
    expect(report.ok).toBe(report.checks.every((c) => c.status !== "fail"));
  });
});
