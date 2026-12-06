import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatPath, jsonSchemas, parseProject, parseSkillManifest, SchemaError } from "./parse.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  JSON.parse(readFileSync(path.join(HERE, "../fixtures/project", name), "utf8"));

describe("parseProject", () => {
  it("returns the project with defaults applied", () => {
    expect(parseProject(fixture("valid/minimal.json")).layers).toEqual([]);
  });

  it("refuses other schema versions before anything else", () => {
    const old = { ...fixture("valid/minimal.json"), vyera: "0.1" };
    expect(() => parseProject(old)).toThrow(/written for schema 0\.1; this engine reads 0\.2/);
    expect(() => parseProject({ vyera: "1.0" })).toThrow(SchemaError);
    expect(() => parseProject({})).toThrow(/missing schema version/);
    expect(() => parseProject(null)).toThrow(/missing schema version/);
  });

  it("names every issue by path", () => {
    try {
      parseProject(fixture("invalid/duplicate-layer-id.json"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaError);
      expect((e as SchemaError).issues[0]?.path).toBe("layers[1].id");
      expect((e as SchemaError).message).toContain('layers[1].id: layer id "a" is already used');
    }
  });
});

describe("helpers", () => {
  it("formats paths", () => {
    expect(formatPath(["decisions", "cuts", 2, "to"])).toBe("decisions.cuts[2].to");
    expect(formatPath([])).toBe("");
  });

  it("parses skill manifests with readable errors", () => {
    expect(() => parseSkillManifest({ name: "Bad Name" })).toThrow(/invalid skill manifest/);
  });
});

describe("JSON Schema", () => {
  it("matches the committed files in json/", () => {
    for (const [name, schema] of Object.entries(jsonSchemas())) {
      const file = path.join(HERE, "../json", `${name}.schema.json`);
      const committed = JSON.parse(readFileSync(file, "utf8"));
      // If this fails, run: pnpm build && pnpm --filter @vyera/schema json-schema
      expect(committed).toEqual(JSON.parse(JSON.stringify(schema)));
    }
  });
});
