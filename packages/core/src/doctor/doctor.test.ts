import { describe, expect, it } from "vitest";
import { doctor } from "./index.js";

describe("doctor", () => {
  it("reports node, tools and skills", async () => {
    const report = await doctor();
    expect(report.checks.map((c) => c.id)).toEqual([
      "node",
      "ffmpeg",
      "ffprobe",
      "whisper",
      "chrome",
      "skills",
    ]);
    expect(report.skills.map((s) => s.name)).toEqual(["backdrop", "base"]);
    // backdrop needs the matte analyser, which this engine does not have yet.
    expect(report.skills[0]?.missing).toContain(
      'the "matte" analyser is not available in this engine yet',
    );
    expect(report.checks.find((c) => c.id === "node")?.status).toBe("ok");
    expect(report.ok).toBe(report.checks.every((c) => c.status !== "fail"));
  });
});
