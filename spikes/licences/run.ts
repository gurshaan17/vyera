/**
 * Renderer licence spike (SPEC §14): the chosen renderer and all of its transitive dependencies
 * are OSI-licensed.
 *
 * Walks the installed production dependency tree of each root package, reading the `license`
 * field of every package.json, and classifies each SPDX expression:
 *
 *   osi        every alternative needed is OSI-approved (for `A OR B`, one is enough)
 *   copyleft   OSI-approved but copyleft (GPL/LGPL/AGPL/MPL/EPL): needs a compatibility review
 *   fail       not OSI-approved, missing, or unknown
 *
 * Roots:
 *   renderer (chosen)   puppeteer-core, as installed for @vyera/spikes
 *   matting runtime     onnxruntime-node, as installed for @vyera/spikes
 *   revideo, motion-canvas   installed into a scratch folder with --ignore-scripts, for comparison
 *
 * Usage: node licences/run.ts [--no-frameworks]
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { ensureDir, OUT, run, SPIKES_DIR } from "../lib/common.ts";

const { values: args } = parseArgs({
  options: { "no-frameworks": { type: "boolean", default: false } },
});

/** OSI-approved licences seen in practice in npm trees (opensource.org/licenses). */
const OSI = new Set([
  "0BSD",
  "AFL-3.0",
  "Apache-2.0",
  "Artistic-2.0",
  "BlueOak-1.0.0",
  "BSD-1-Clause",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSL-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MS-PL",
  "NCSA",
  "PostgreSQL",
  "Python-2.0",
  "UPL-1.0",
  "Unlicense",
  "W3C",
  "Zlib",
  "ZPL-2.1",
]);
const COPYLEFT = /^(A?GPL|LGPL|MPL|EPL|EUPL|CDDL|OSL)-/;

type Verdict = "osi" | "copyleft" | "fail";

/** Classify an SPDX expression. Handles OR / AND and parentheses; WITH exceptions are kept. */
function classify(expr: string | undefined): Verdict {
  if (!expr) return "fail";
  const clean = expr.replace(/[()]/g, " ").trim();
  const ors = clean.split(/\s+OR\s+/i);
  const rank = { osi: 0, copyleft: 1, fail: 2 } as const;
  let best: Verdict = "fail";
  for (const alt of ors) {
    let worst: Verdict = "osi";
    for (const id of alt.split(/\s+AND\s+/i)) {
      const base = (id.split(/\s+WITH\s+/i)[0] ?? "").trim().replace(/\+$/, "");
      const v: Verdict = OSI.has(base) ? "osi" : COPYLEFT.test(base) ? "copyleft" : "fail";
      if (rank[v] > rank[worst]) worst = v;
    }
    if (rank[worst] < rank[best]) best = worst;
  }
  return best;
}

interface Pkg {
  name: string;
  version: string;
  license: string;
  verdict: Verdict;
}

/** Find `name` from `fromDir` the way Node does: nearest node_modules walking up. */
function resolveDep(fromDir: string, name: string): string | null {
  let dir = fromDir;
  for (;;) {
    const candidates =
      path.basename(dir) === "node_modules"
        ? [path.join(dir, name)]
        : [path.join(dir, "node_modules", name)];
    for (const c of candidates) {
      if (existsSync(path.join(c, "package.json"))) return realpathSync(c);
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function licenseOf(pj: Record<string, unknown>): string {
  const l = pj.license ?? pj.licenses;
  if (typeof l === "string") return l;
  if (Array.isArray(l)) return l.map((x) => (x as { type?: string }).type ?? "?").join(" OR ");
  if (l && typeof l === "object") return (l as { type?: string }).type ?? "";
  return "";
}

/** Production dependency closure of the package at `root` (dependencies + installed optionals). */
function closure(root: string): Pkg[] {
  const seen = new Map<string, Pkg>();
  const missing: string[] = [];
  const visit = (dir: string) => {
    const pj = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
    const key = `${pj.name}@${pj.version}`;
    if (seen.has(key)) return;
    const license = licenseOf(pj);
    seen.set(key, {
      name: String(pj.name),
      version: String(pj.version),
      license: license || "(none)",
      verdict: classify(license),
    });
    const deps = {
      ...(pj.dependencies as Record<string, string> | undefined),
      ...(pj.optionalDependencies as Record<string, string> | undefined),
    };
    for (const name of Object.keys(deps)) {
      const d = resolveDep(dir, name);
      if (d) visit(d);
      else if (!(pj.optionalDependencies as Record<string, string> | undefined)?.[name]) {
        missing.push(`${name} (from ${key})`);
      }
    }
  };
  visit(realpathSync(root));
  if (missing.length) console.warn(`  unresolved: ${missing.join(", ")}`);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function summarise(label: string, pkgs: Pkg[]) {
  const by = (v: Verdict) => pkgs.filter((p) => p.verdict === v);
  const licences = new Map<string, number>();
  for (const p of pkgs) licences.set(p.license, (licences.get(p.license) ?? 0) + 1);
  const pass = by("fail").length === 0 && by("copyleft").length === 0;
  console.log(
    `\n${label}: ${pkgs.length} packages, ${by("osi").length} OSI, ${by("copyleft").length} copyleft, ` +
      `${by("fail").length} failing  →  ${pass ? "PASS" : "REVIEW"}`,
  );
  console.log(`  licences: ${[...licences].map(([l, n]) => `${l} ×${n}`).join(", ")}`);
  for (const p of [...by("copyleft"), ...by("fail")]) {
    console.log(`  ${p.verdict.toUpperCase().padEnd(8)} ${p.name}@${p.version}  ${p.license}`);
  }
  return {
    label,
    pass,
    count: pkgs.length,
    licences: Object.fromEntries(licences),
    packages: pkgs,
  };
}

const reports = [];
const local = (name: string) => path.join(SPIKES_DIR, "node_modules", name);
reports.push(summarise("renderer (chosen): puppeteer-core", closure(local("puppeteer-core"))));
reports.push(summarise("matting runtime: onnxruntime-node", closure(local("onnxruntime-node"))));

if (!args["no-frameworks"]) {
  const scratch = path.join(os.tmpdir(), "vyera-licence-spike");
  mkdirSync(scratch, { recursive: true });
  writeFileSync(path.join(scratch, "package.json"), '{"name":"scratch","private":true}\n');
  console.log(`\ninstalling framework candidates into ${scratch} (scripts disabled)…`);
  await run("npm", [
    "install",
    "--prefix",
    scratch,
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--omit=dev",
    "@revideo/core",
    "@revideo/renderer",
    "@motion-canvas/core",
    "@motion-canvas/2d",
    "@motion-canvas/vite-plugin",
  ]);
  const nm = (name: string) => path.join(scratch, "node_modules", name);
  const merge = (...roots: string[]) => {
    const all = new Map<string, Pkg>();
    for (const r of roots) for (const p of closure(r)) all.set(`${p.name}@${p.version}`, p);
    return [...all.values()];
  };
  reports.push(
    summarise(
      "revideo: @revideo/core + renderer",
      merge(nm("@revideo/core"), nm("@revideo/renderer")),
    ),
  );
  reports.push(
    summarise(
      "motion-canvas: core + 2d + vite-plugin",
      merge(nm("@motion-canvas/core"), nm("@motion-canvas/2d"), nm("@motion-canvas/vite-plugin")),
    ),
  );
}

const outDir = ensureDir(path.join(OUT, "licences"));
writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(reports, null, 2)}\n`);
console.log(`\nfull lists: ${path.join(outDir, "report.json")}`);
