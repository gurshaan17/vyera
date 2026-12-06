/**
 * JSON Patch (RFC 6902) apply and diff, over plain JSON values.
 *
 * `applyPatch` is atomic: it works on a deep copy and either returns the patched document or
 * throws, leaving the input untouched. `diff` produces a patch that turns one document into
 * another; revert uses it so that every revision, including a revert, records the patch that
 * produced it.
 */
import type { JsonPointer, Patch, PatchOp } from "@vyera/schema";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export class PatchError extends Error {
  readonly index: number;
  readonly op: PatchOp;
  constructor(index: number, op: PatchOp, message: string) {
    super(`patch operation ${index} (${op.op} ${op.path}): ${message}`);
    this.name = "PatchError";
    this.index = index;
    this.op = op;
  }
}

/** RFC 6901: `/a~1b/c~0d` → `["a/b", "c~d"]`. */
export function parsePointer(pointer: JsonPointer): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new Error(`invalid JSON Pointer "${pointer}"`);
  return pointer
    .slice(1)
    .split("/")
    .map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function formatPointer(tokens: readonly string[]): JsonPointer {
  return tokens.map((t) => `/${t.replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

const isObject = (v: unknown): v is { [key: string]: Json } =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function clone<T>(v: T): T {
  return structuredClone(v);
}

/** Deep equality for JSON values (object key order does not matter). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}

function arrayIndex(token: string, length: number, allowEnd: boolean): number {
  if (token === "-" && allowEnd) return length;
  if (!/^(0|[1-9]\d*)$/.test(token)) throw new Error(`"${token}" is not an array index`);
  const i = Number(token);
  if (i > length || (!allowEnd && i === length)) throw new Error(`index ${i} is out of bounds`);
  return i;
}

/** The container that holds the last token of `tokens`, plus that token. */
function parentOf(doc: Json, tokens: string[]): { parent: Json; key: string } {
  let node: Json = doc;
  for (const t of tokens.slice(0, -1)) {
    if (Array.isArray(node)) node = node[arrayIndex(t, node.length, false)] as Json;
    else if (isObject(node) && Object.hasOwn(node, t)) node = node[t] as Json;
    else throw new Error(`path does not exist at "${t}"`);
  }
  return { parent: node, key: tokens[tokens.length - 1] as string };
}

function get(doc: Json, tokens: string[]): Json {
  if (tokens.length === 0) return doc;
  const { parent, key } = parentOf(doc, tokens);
  if (Array.isArray(parent)) return parent[arrayIndex(key, parent.length, false)] as Json;
  if (isObject(parent) && Object.hasOwn(parent, key)) return parent[key] as Json;
  throw new Error("path does not exist");
}

function add(doc: Json, tokens: string[], value: Json): Json {
  if (tokens.length === 0) return value;
  const { parent, key } = parentOf(doc, tokens);
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, true), 0, value);
  else if (isObject(parent)) {
    // defineProperty, not assignment, so a "__proto__" key is data and never a prototype.
    Object.defineProperty(parent, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else throw new Error("cannot add a member to a non-container");
  return doc;
}

function remove(doc: Json, tokens: string[]): Json {
  if (tokens.length === 0) throw new Error("cannot remove the whole document");
  const { parent, key } = parentOf(doc, tokens);
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, false), 1);
  else if (isObject(parent) && Object.hasOwn(parent, key)) delete parent[key];
  else throw new Error("path does not exist");
  return doc;
}

function applyOp(doc: Json, op: PatchOp): Json {
  const path = parsePointer(op.path);
  switch (op.op) {
    case "add":
      return add(doc, path, clone(op.value as Json));
    case "remove":
      return remove(doc, path);
    case "replace":
      get(doc, path); // must exist
      return add(remove(doc, path), path, clone(op.value as Json));
    case "move": {
      const from = parsePointer(op.from);
      if (path.length > from.length && from.every((t, i) => t === path[i])) {
        throw new Error("cannot move a value into one of its own children");
      }
      const value = get(doc, from);
      return add(remove(doc, from), path, value);
    }
    case "copy":
      return add(doc, path, clone(get(doc, parsePointer(op.from))));
    case "test":
      if (!jsonEqual(get(doc, path), op.value)) throw new Error("test failed: value differs");
      return doc;
  }
}

/** Apply a patch to a copy of `doc`. Throws `PatchError` and changes nothing on failure. */
export function applyPatch<T>(doc: T, patch: Patch): T {
  let out = clone(doc) as unknown as Json;
  patch.forEach((op, i) => {
    try {
      out = applyOp(out, op);
    } catch (e) {
      throw new PatchError(i, op, (e as Error).message);
    }
  });
  return out as unknown as T;
}

/**
 * A patch that turns `a` into `b`. Objects are diffed key by key; arrays element by element
 * with trailing adds and removes. Not minimal, but always correct: applyPatch(a, diff(a, b))
 * equals b.
 */
export function diff(a: unknown, b: unknown, base: string[] = []): Patch {
  if (jsonEqual(a, b)) return [];
  const path = formatPointer(base);
  if (isObject(a) && isObject(b)) {
    const ops: Patch = [];
    for (const k of Object.keys(a)) {
      if (!Object.hasOwn(b, k)) ops.push({ op: "remove", path: formatPointer([...base, k]) });
    }
    for (const k of Object.keys(b)) {
      if (!Object.hasOwn(a, k)) {
        ops.push({ op: "add", path: formatPointer([...base, k]), value: clone(b[k]) as Json });
      } else ops.push(...diff(a[k], b[k], [...base, k]));
    }
    return ops;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const ops: Patch = [];
    const common = Math.min(a.length, b.length);
    for (let i = 0; i < common; i++) ops.push(...diff(a[i], b[i], [...base, String(i)]));
    // Remove from the end backwards so indices stay valid, then append.
    for (let i = a.length - 1; i >= b.length; i--) {
      ops.push({ op: "remove", path: formatPointer([...base, String(i)]) });
    }
    for (let i = a.length; i < b.length; i++) {
      ops.push({ op: "add", path: formatPointer([...base, "-"]), value: clone(b[i]) as Json });
    }
    return ops;
  }
  if (base.length === 0) throw new Error("diff: the two documents must both be objects or arrays");
  return [{ op: "replace", path, value: clone(b) as Json }];
}
