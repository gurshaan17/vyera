import { describe, expect, it } from "vitest";
import { compareVersions, parseVersion, satisfies } from "./semver.js";

describe("versions", () => {
  it("parses and orders", () => {
    expect(parseVersion("1.2.3-beta.1+build")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["beta", "1"],
    });
    expect(() => parseVersion("1.2")).toThrow();
    const sorted = [
      "1.0.0",
      "0.10.0",
      "1.0.0-rc.1",
      "0.9.9",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-alpha",
    ].sort(compareVersions);
    expect(sorted).toEqual([
      "0.9.9",
      "0.10.0",
      "1.0.0-alpha",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
    ]);
  });
});

describe("satisfies", () => {
  const cases: [string, string, boolean][] = [
    ["0.2.5", ">=0.2 <0.3", true],
    ["0.3.0", ">=0.2 <0.3", false],
    ["0.1.9", ">=0.2 <0.3", false],
    ["0.0.0", ">=0.0 <0.3", true],
    ["0.2.0", "^0.2.0", true],
    ["0.2.9", "^0.2.0", true],
    ["0.3.0", "^0.2.0", false],
    ["0.0.3", "^0.0.3", true],
    ["0.0.4", "^0.0.3", false],
    ["1.9.0", "^1.2", true],
    ["2.0.0", "^1", false],
    ["0.2.7", "~0.2.1", true],
    ["0.3.0", "~0.2.1", false],
    ["0.2.4", "0.2", true],
    ["0.3.0", "0.2", false],
    ["0.2.4", "=0.2.4", true],
    ["0.2.5", "0.2.4", false],
    ["1.0.1", ">1", false],
    ["2.0.0", ">1", true],
    ["1.0.1", ">1.0.0", true],
    ["1.5.0", "<=1", true],
    ["2.0.0", "<=1", false],
    ["0.3.0-dev.1", ">=0.3 <0.4", true],
    ["0.3.0-dev.1", "<0.3", false],
  ];
  it.each(cases)("%s in %s → %s", (v, range, ok) => {
    expect(satisfies(v, range)).toBe(ok);
  });

  it("refuses ranges it cannot read", () => {
    expect(() => satisfies("1.0.0", ">= 1")).toThrow(/comparator/);
  });
});
