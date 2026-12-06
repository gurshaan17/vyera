/**
 * The small semantic-versioning subset skill manifests use for `engine` (spec §7.2):
 * space-separated comparators (`>=0.2 <0.3`), carets (`^0.2.0`), tildes (`~0.2.1`) and exact
 * versions. Missing parts count as zero for comparisons, and as wildcards for `=`, `^` and `~`.
 * Ranges cannot name pre-releases, so a pre-release engine (`0.3.0-dev.1`) is checked as its
 * release (`0.3.0`).
 */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseVersion(v: string): Version {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
  if (!m) throw new Error(`"${v}" is not a semantic version`);
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split(".") : [],
  };
}

function comparePre(a: string[], b: string[]): number {
  if (!a.length || !b.length) return a.length ? -1 : b.length ? 1 : 0; // release > pre-release
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return Number(x) - Number(y);
    if (nx) return -1;
    if (ny) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: Version | string, b: Version | string): number {
  const x = typeof a === "string" ? parseVersion(a) : a;
  const y = typeof b === "string" ? parseVersion(b) : b;
  return (
    x.major - y.major ||
    x.minor - y.minor ||
    x.patch - y.patch ||
    comparePre(x.prerelease, y.prerelease)
  );
}

type Bound = { op: ">=" | ">" | "<=" | "<"; v: Version };

/** Expand one comparator into plain bounds. */
function bounds(token: string): Bound[] {
  const m = /^(>=|<=|>|<|=|\^|~)?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(token);
  if (!m) throw new Error(`"${token}" is not a version comparator`);
  const op = m[1] ?? "=";
  const parts = [m[2], m[3], m[4]].filter((p): p is string => p !== undefined).map(Number);
  const [major = 0, minor = 0, patch = 0] = parts;
  const v = (a: number, b: number, c: number): Version => ({
    major: a,
    minor: b,
    patch: c,
    prerelease: [],
  });
  const low = v(major, minor, patch);
  const exclusiveTop = (): Version => {
    if (parts.length === 1) return v(major + 1, 0, 0);
    if (parts.length === 2) return v(major, minor + 1, 0);
    return v(major, minor, patch + 1);
  };
  switch (op) {
    case ">=":
    case "<":
      return [{ op, v: low }];
    // Like npm, a partial version covers its whole span: `>1` is `>=2.0.0`, `<=1` is `<2.0.0`.
    case ">":
      return [parts.length === 3 ? { op, v: low } : { op: ">=", v: exclusiveTop() }];
    case "<=":
      return [parts.length === 3 ? { op, v: low } : { op: "<", v: exclusiveTop() }];
    case "=":
      return [
        { op: ">=", v: low },
        { op: "<", v: exclusiveTop() },
      ];
    case "~":
      return [
        { op: ">=", v: low },
        { op: "<", v: parts.length === 1 ? v(major + 1, 0, 0) : v(major, minor + 1, 0) },
      ];
    default: {
      // ^: the left-most non-zero part may not change.
      let top: Version;
      if (major > 0 || parts.length === 1) top = v(major + 1, 0, 0);
      else if (minor > 0 || parts.length === 2) top = v(0, minor + 1, 0);
      else top = v(0, 0, patch + 1);
      return [
        { op: ">=", v: low },
        { op: "<", v: top },
      ];
    }
  }
}

/** Does `version` satisfy `range`? */
export function satisfies(version: string, range: string): boolean {
  const ver = { ...parseVersion(version), prerelease: [] };
  return range
    .trim()
    .split(/\s+/)
    .flatMap(bounds)
    .every(({ op, v }) => {
      const c = compareVersions(ver, v);
      return op === ">=" ? c >= 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c < 0;
    });
}
