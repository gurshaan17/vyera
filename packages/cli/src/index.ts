#!/usr/bin/env node
import { parseArgs } from "node:util";
import { type DoctorReport, doctor, ENGINE_VERSION } from "@vyera/core";

const HELP = `vyera ${ENGINE_VERSION}: local, agent-driven short-form video editing

Usage: vyera <command> [options]

Commands:
  doctor [--json]   Check that this machine can run Vyera
  help              Show this help

Coming in Milestone 1: init, add, make, render, preview

Options:
  -v, --version     Print the engine version
  -h, --help        Show this help
`;

const ICON = { ok: "✔", warn: "!", fail: "✘" } as const;

function printDoctor(report: DoctorReport): void {
  console.log(
    `vyera ${report.engine} (schema ${report.schema}) on ${report.platform}/${report.arch}\n`,
  );
  for (const check of report.checks) {
    console.log(`  ${ICON[check.status]} ${check.id.padEnd(8)} ${check.detail}`);
    if (check.fix) console.log(`    → ${check.fix}`);
  }
  if (report.skills.length || report.skillProblems.length) console.log("\nSkills:");
  for (const skill of report.skills) {
    const mark = skill.runnable ? ICON.ok : ICON.warn;
    console.log(`  ${mark} ${skill.name.padEnd(8)} ${skill.version} (${skill.source})`);
    for (const m of skill.missing) console.log(`    → ${m}`);
    for (const n of skill.notes) console.log(`    · ${n}`);
  }
  for (const p of report.skillProblems) {
    console.log(`  ${ICON.fail} ${p.dir}`);
    for (const i of p.issues) console.log(`    → ${i.file}: ${i.message}`);
  }
  console.log(report.ok ? "\nAll required checks passed." : "\nSome required checks failed.");
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      version: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.version) {
    console.log(ENGINE_VERSION);
    return 0;
  }

  const [command] = positionals;
  if (!command || command === "help" || values.help) {
    console.log(HELP);
    return 0;
  }

  switch (command) {
    case "doctor": {
      const report = await doctor();
      if (values.json) console.log(JSON.stringify(report, null, 2));
      else printDoctor(report);
      return report.ok ? 0 : 1;
    }
    default:
      console.error(`Unknown command "${command}". Run "vyera help".`);
      return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
