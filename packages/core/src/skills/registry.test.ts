import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bundledSkillsDir,
  defaultSkillRoots,
  discoverSkills,
  SkillNotFoundError,
} from "./registry.js";

let tmp: string;
const saved = { ...process.env };
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "vyera-registry-"));
});
afterEach(async () => {
  process.env = { ...saved };
  await rm(tmp, { recursive: true, force: true });
});

async function writeSkill(root: string, name: string, over: Record<string, unknown> = {}) {
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      name,
      version: "0.1.0",
      engine: ">=0.0",
      description: `${name} skill`,
      inputs: ["talking-head"],
      license: "Apache-2.0",
      ...over,
    }),
  );
  await writeFile(path.join(dir, "SKILL.md"), `# ${name}`);
}

describe("discoverSkills", () => {
  it("finds the engine's own skills", async () => {
    expect(bundledSkillsDir()).toMatch(/skills$/);
    process.env.VYERA_HOME = tmp;
    const reg = await discoverSkills(defaultSkillRoots());
    expect(reg.list().map((s) => s.manifest.name)).toEqual(["backdrop", "base"]);
    expect(reg.get("backdrop").source).toBe("bundled");
  });

  it("gives earlier roots precedence and reports what it hid", async () => {
    const a = path.join(tmp, "a");
    const b = path.join(tmp, "b");
    await writeSkill(a, "base");
    await writeSkill(b, "base", { version: "9.0.0" });
    await writeSkill(b, "extra", { extends: "base" });
    const reg = await discoverSkills([
      { dir: a, source: "bundled" },
      { dir: b, source: "user" },
    ]);
    expect(reg.get("base").manifest.version).toBe("0.1.0");
    expect(reg.get("extra").source).toBe("user");
    expect(reg.shadowed).toEqual([
      { name: "base", dir: path.join(b, "base"), by: path.join(a, "base") },
    ]);
  });

  it("drops skills with broken or circular extends, and invalid skills", async () => {
    await writeSkill(tmp, "orphan", { extends: "missing" });
    await writeSkill(tmp, "ping", { extends: "pong" });
    await writeSkill(tmp, "pong", { extends: "ping" });
    await writeSkill(tmp, "child", { extends: "orphan" });
    await mkdir(path.join(tmp, "junk"));
    const reg = await discoverSkills([{ dir: tmp, source: "extra" }]);
    expect(reg.list()).toEqual([]);
    const byDir = Object.fromEntries(
      reg.problems.map((p) => [path.basename(p.dir), p.issues[0]?.message]),
    );
    expect(byDir).toEqual({
      junk: "missing",
      orphan: 'extends "missing", which is not installed',
      child: 'extends "orphan", which cannot be used: "missing" is not installed',
      ping: "extends itself through ping → pong → ping",
      pong: "extends itself through pong → ping → pong",
    });
  });

  it("says what is installed when a skill is missing", async () => {
    await writeSkill(tmp, "base");
    const reg = await discoverSkills([{ dir: tmp, source: "extra" }]);
    expect(() => reg.get("nope")).toThrow(SkillNotFoundError);
    expect(() => reg.get("nope")).toThrow(/installed skills: base/);
  });
});
