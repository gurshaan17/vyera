import { describe, expect, it } from "vitest";
import { isSupportedSchemaVersion, parseSchemaVersion, SCHEMA_VERSION } from "./index.js";

describe("schema versioning", () => {
  it("parses MAJOR.MINOR", () => {
    expect(parseSchemaVersion("1.4")).toEqual({ major: 1, minor: 4 });
  });

  it("rejects malformed versions", () => {
    expect(() => parseSchemaVersion("1")).toThrow();
    expect(() => parseSchemaVersion("v1.0")).toThrow();
  });

  it("accepts the current version", () => {
    expect(isSupportedSchemaVersion(SCHEMA_VERSION)).toBe(true);
  });

  it("refuses other majors and, pre-1.0, other minors", () => {
    expect(isSupportedSchemaVersion("1.0", "0.2")).toBe(false);
    expect(isSupportedSchemaVersion("0.1", "0.2")).toBe(false);
  });

  it("accepts older minors after 1.0", () => {
    expect(isSupportedSchemaVersion("1.1", "1.3")).toBe(true);
    expect(isSupportedSchemaVersion("1.4", "1.3")).toBe(false);
  });
});
