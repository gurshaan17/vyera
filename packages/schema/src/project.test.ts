import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Project } from "./project.js";

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/project");
const load = (kind: "valid" | "invalid") =>
  readdirSync(path.join(FIXTURES, kind))
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(path.join(FIXTURES, kind, f), "utf8"))] as const);

describe("project schema fixtures", () => {
  for (const [name, json] of load("valid")) {
    it(`accepts valid/${name}`, () => {
      const r = Project.safeParse(json);
      expect(r.error?.issues ?? []).toEqual([]);
    });
  }
  for (const [name, json] of load("invalid")) {
    it(`rejects invalid/${name}`, () => {
      expect(Project.safeParse(json).success).toBe(false);
    });
  }
});

describe("project defaults", () => {
  const minimal = load("valid").find(([n]) => n === "minimal.json")?.[1];

  it("fills decisions, layers and analysis", () => {
    const p = Project.parse(minimal);
    expect(p.layers).toEqual([]);
    expect(p.analysis).toEqual({});
    expect(p.decisions.cuts).toEqual([]);
    expect(p.decisions.music).toEqual({ enabled: true, duck: true });
    expect(p.decisions.captions).toEqual({ enabled: true, maxWordsPerLine: 3 });
    expect(p.look.overrides).toEqual({});
  });

  it("marks items as skill-origin unless told otherwise", () => {
    const p = Project.parse(load("valid").find(([n]) => n === "all-layer-types.json")?.[1]);
    expect(p.layers.find((l) => l.id === "title")?.origin).toBe("user");
    expect(p.layers.find((l) => l.id === "caps")?.origin).toBe("skill");
    expect(p.layers.every((l) => l.behindSubject === false)).toBe(true);
  });

  it("points at the offending layer for duplicate ids", () => {
    const json = load("invalid").find(([n]) => n === "duplicate-layer-id.json")?.[1];
    const issue = Project.safeParse(json).error?.issues[0];
    expect(issue?.path).toEqual(["layers", 1, "id"]);
  });
});
