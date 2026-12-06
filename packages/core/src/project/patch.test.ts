import type { Patch } from "@vyera/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyPatch, diff, formatPointer, jsonEqual, PatchError, parsePointer } from "./patch.js";

describe("JSON Pointer", () => {
  it("round-trips escapes", () => {
    expect(parsePointer("/a~1b/c~0d/0")).toEqual(["a/b", "c~d", "0"]);
    expect(formatPointer(["a/b", "c~d", "0"])).toBe("/a~1b/c~0d/0");
    expect(parsePointer("")).toEqual([]);
  });
});

describe("applyPatch (RFC 6902 appendix A)", () => {
  const cases: [string, unknown, Patch, unknown][] = [
    [
      "add an object member",
      { foo: "bar" },
      [{ op: "add", path: "/baz", value: "qux" }],
      { foo: "bar", baz: "qux" },
    ],
    [
      "add an array element",
      { foo: ["bar", "baz"] },
      [{ op: "add", path: "/foo/1", value: "qux" }],
      { foo: ["bar", "qux", "baz"] },
    ],
    [
      "remove an object member",
      { baz: "qux", foo: "bar" },
      [{ op: "remove", path: "/baz" }],
      { foo: "bar" },
    ],
    [
      "remove an array element",
      { foo: ["bar", "qux", "baz"] },
      [{ op: "remove", path: "/foo/1" }],
      { foo: ["bar", "baz"] },
    ],
    [
      "replace a value",
      { baz: "qux", foo: "bar" },
      [{ op: "replace", path: "/baz", value: "boo" }],
      { baz: "boo", foo: "bar" },
    ],
    [
      "move a value",
      { foo: { bar: "baz", waldo: "fred" }, qux: { corge: "grault" } },
      [{ op: "move", from: "/foo/waldo", path: "/qux/thud" }],
      { foo: { bar: "baz" }, qux: { corge: "grault", thud: "fred" } },
    ],
    [
      "move an array element",
      { foo: ["all", "grass", "cows", "eat"] },
      [{ op: "move", from: "/foo/1", path: "/foo/3" }],
      { foo: ["all", "cows", "eat", "grass"] },
    ],
    [
      "append with -",
      { foo: ["bar"] },
      [{ op: "add", path: "/foo/-", value: ["abc", "def"] }],
      { foo: ["bar", ["abc", "def"]] },
    ],
    [
      "copy",
      { a: { b: 1 } },
      [{ op: "copy", from: "/a", path: "/c" }],
      { a: { b: 1 }, c: { b: 1 } },
    ],
    [
      "test passes",
      { baz: "qux", foo: ["a", 2, "c"] },
      [{ op: "test", path: "/foo", value: ["a", 2, "c"] }],
      { baz: "qux", foo: ["a", 2, "c"] },
    ],
    [
      "escaped keys",
      { "/": 9, "~1": 10 },
      [{ op: "replace", path: "/~01", value: 11 }],
      { "/": 9, "~1": 11 },
    ],
  ];
  for (const [name, doc, patch, expected] of cases) {
    it(name, () => expect(applyPatch(doc, patch)).toEqual(expected));
  }

  it("fails on missing targets, bad indices and failed tests", () => {
    expect(() => applyPatch({ foo: "bar" }, [{ op: "replace", path: "/baz", value: 1 }])).toThrow(
      PatchError,
    );
    expect(() => applyPatch({ foo: [1] }, [{ op: "add", path: "/foo/5", value: 1 }])).toThrow(
      /out of bounds/,
    );
    expect(() => applyPatch({ foo: [1] }, [{ op: "add", path: "/foo/01", value: 1 }])).toThrow(
      /not an array index/,
    );
    expect(() => applyPatch({ baz: "qux" }, [{ op: "test", path: "/baz", value: "bar" }])).toThrow(
      /test failed/,
    );
    expect(() =>
      applyPatch({ a: { b: {} } }, [{ op: "move", from: "/a", path: "/a/b/c" }]),
    ).toThrow(/own children/);
  });

  it("is atomic: a failing patch leaves the input untouched", () => {
    const doc = { list: [1, 2, 3], keep: true };
    const before = structuredClone(doc);
    expect(() =>
      applyPatch(doc, [
        { op: "remove", path: "/list/0" },
        { op: "remove", path: "/missing" },
      ]),
    ).toThrow(PatchError);
    expect(doc).toEqual(before);
  });

  it("reports which operation failed", () => {
    try {
      applyPatch({ a: 1 }, [
        { op: "replace", path: "/a", value: 2 },
        { op: "remove", path: "/b" },
      ]);
      expect.unreachable();
    } catch (e) {
      expect((e as PatchError).index).toBe(1);
    }
  });

  it("treats __proto__ as an ordinary key", () => {
    const out = applyPatch({}, [
      { op: "add", path: "/__proto__", value: { polluted: true } },
    ]) as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(out, "__proto__")).toBe(true);
  });
});

describe("diff", () => {
  it("produces a patch that turns a into b (property)", () => {
    const doc = fc.dictionary(fc.string(), fc.jsonValue({ maxDepth: 4 }));
    fc.assert(
      fc.property(doc, doc, (a, b) => {
        const out = applyPatch(a, diff(a, b));
        expect(jsonEqual(out, b)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("is empty for equal documents and uses small operations", () => {
    expect(diff({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toEqual([]);
    expect(diff({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } })).toEqual([
      { op: "replace", path: "/a/c", value: 3 },
    ]);
    expect(diff({ l: [1, 2, 3] }, { l: [1] })).toEqual([
      { op: "remove", path: "/l/2" },
      { op: "remove", path: "/l/1" },
    ]);
  });
});
