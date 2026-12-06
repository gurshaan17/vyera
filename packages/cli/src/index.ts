#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import {
  composeProject,
  type DoctorReport,
  doctor,
  ENGINE_VERSION,
  formatTranscript,
  makeProject,
  renderContactSheet,
  renderProject,
} from "@vyera/core";

const HELP = `vyera ${ENGINE_VERSION}: local, agent-driven short-form video editing

Usage: vyera <command> [options]

Commands:
  make <clip> --skill <name> [--theme <skill/theme>] [--project <dir>]
                    Analyse a clip and make a first edit in a skill's style
  render <project> [--mode proxy|final] [--out <file>]
                    Render the project to video (proxy by default)
  contact-sheet <project>
                    One image of frames across the edit, to check it
  transcript <project>
                    The transcript with word indices, emphasis and cuts
  doctor [--json]   Check that this machine can run Vyera
  help              Show this help

Options:
  --json            Print results as JSON
  -v, --version     Print the engine version
  -h, --help        Show this help
`;

/** One progress line on stderr, rewritten in place on a terminal. */
function progress(label: string, fraction?: number): void {
  const pct = fraction === undefined ? "" : ` ${Math.round(fraction * 100)}%`;
  if (process.stderr.isTTY) process.stderr.write(`\r\x1b[2K${label}${pct}`);
  else if (fraction === undefined || fraction === 1) process.stderr.write(`${label}${pct}\n`);
}
const doneProgress = () => {
  if (process.stderr.isTTY) process.stderr.write("\r\x1b[2K");
};

function need(value: string | undefined, what: string): string {
  if (!value) throw new UsageError(`missing ${what}`);
  return value;
}

class UsageError extends Error {}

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
      skill: { type: "string" },
      theme: { type: "string" },
      project: { type: "string" },
      mode: { type: "string", default: "proxy" },
      out: { type: "string" },
      version: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.version) {
    console.log(ENGINE_VERSION);
    return 0;
  }

  const [command, target] = positionals;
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
    case "make": {
      const clip = path.resolve(need(target, "the clip"));
      const r = await makeProject(clip, need(values.skill, "--skill"), {
        theme: values.theme,
        dir: values.project ? path.resolve(values.project) : undefined,
        onProgress: (p) =>
          progress(p.detail ? `analysing: ${p.detail.analyser}` : p.stage, p.detail?.fraction),
      });
      doneProgress();
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`${r.dir} (revision ${r.revision}, ${r.theme})`);
        console.log(`  ${r.seconds.source.toFixed(1)}s → ${r.seconds.edit.toFixed(1)}s`);
        if (r.emphasis.length) {
          console.log(`  emphasis: ${r.emphasis.map((e) => e.text).join(", ")}`);
        }
        if (r.contactSheet) console.log(`  contact sheet: ${r.contactSheet}`);
        for (const i of r.issues) console.log(`  ! ${i.where}: ${i.message}`);
      }
      return 0;
    }
    case "render": {
      const mode = values.mode;
      if (mode !== "proxy" && mode !== "final") throw new UsageError("--mode is proxy or final");
      const r = await renderProject(path.resolve(need(target, "the project")), mode, {
        out: values.out ? path.resolve(values.out) : undefined,
        onProgress: (p) => progress(`rendering ${mode}: ${p.stage}`, p.fraction),
      });
      doneProgress();
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`${r.file} (revision ${r.revision}, ${r.seconds.toFixed(1)}s)`);
        for (const i of r.issues) console.log(`  ! ${i.where}: ${i.message}`);
      }
      return 0;
    }
    case "contact-sheet": {
      const r = await renderContactSheet(path.resolve(need(target, "the project")));
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(r.file);
        for (const i of r.issues) console.log(`  ! ${i.where}: ${i.message}`);
      }
      return 0;
    }
    case "transcript": {
      const { scene, words } = await composeProject(path.resolve(need(target, "the project")));
      console.log(formatTranscript(scene, words));
      return 0;
    }
    default:
      console.error(`Unknown command "${command}". Run "vyera help".`);
      return 2;
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  doneProgress();
  console.error(`vyera: ${(e as Error).message}`);
  process.exitCode = e instanceof UsageError ? 2 : 1;
}
