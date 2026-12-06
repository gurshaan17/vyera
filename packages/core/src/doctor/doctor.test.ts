import { describe, expect, it } from "vitest";
import { RVM_MODEL } from "../analysis/matte.js";
import { hasModel } from "../runtime/models.js";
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
    // backdrop needs matte: the analyser exists, and its GPL model is fetched on first use.
    const backdrop = report.skills[0];
    expect(backdrop?.missing.join("\n")).not.toContain("matte");
    if (!(await hasModel(RVM_MODEL))) {
      expect(backdrop?.notes).toContain(
        "downloads the rvm-mobilenetv3 model (15 MB, GPL-3.0) on first use",
      );
    }
    expect(report.checks.find((c) => c.id === "node")?.status).toBe("ok");
    expect(report.ok).toBe(report.checks.every((c) => c.status !== "fail"));
  });
});
