const repo = "https://github.com/gurshaan17/vyera";

export const links = {
  repo,
  spec: `${repo}/blob/main/docs/SPEC.md`,
  skills: `${repo}/blob/main/docs/SPEC.md#7-skills-and-themes`,
  contributing: `${repo}/blob/main/CONTRIBUTING.md`,
  license: `${repo}/blob/main/LICENSE`,
};

export const clients = ["Claude Code", "Claude Desktop", "Codex", "Any MCP client"];

export const steps = [
  {
    n: "01",
    title: "Install once",
    code: "npx vyera init",
    body: "Sets up the engine, connects it to your AI apps and checks your machine.",
  },
  {
    n: "02",
    title: "Hand over a clip",
    code: "/backdrop ~/Desktop/take1.mov",
    body: "Your agent cuts the dead air, picks the words that matter, then builds captions, motion and sound.",
  },
  {
    n: "03",
    title: "Talk to revise",
    code: "“make that word orange”",
    body: "Every change is a new revision. Ask for a different look and the cuts stay as they are.",
  },
];

export const principles = [
  {
    stat: "$0",
    title: "Free, for real",
    body: "Apache-2.0 engine. Every skill is free. No account, no credits, no licence server.",
  },
  {
    stat: "Local",
    title: "Stays on your machine",
    body: "Footage, transcripts and renders never leave your computer. After setup it works offline.",
  },
  {
    stat: "MCP",
    title: "Built for agents",
    body: "Your agent reads a compact transcript and one contact sheet, not the video. Works with any MCP client.",
  },
  {
    stat: "{ }",
    title: "Open all the way down",
    body: "Every edit is a readable JSON project. Inspect it, version it, change it by hand or from other tools.",
  },
];

export const pipeline = [
  {
    title: "Analyse",
    body: "Probe, word timings, silences, beats and the subject cut-out are worked out once, then cached.",
  },
  {
    title: "Edit",
    body: "A project folder keeps cut decisions apart from the look, with a revision for every change.",
  },
  {
    title: "Render",
    body: "Deterministic frames from stills to a contact sheet, a proxy or the final MP4, with captions and a cover frame.",
  },
];

export type MilestoneStatus = "now" | "next" | "later";

export const roadmap: { id: string; title: string; detail: string; status: MilestoneStatus }[] = [
  {
    id: "M0",
    title: "Spikes",
    detail: "Rendering, matting and transcription measured against targets",
    status: "now",
  },
  {
    id: "M1",
    title: "MVP",
    detail: "Engine, CLI, MCP server, the backdrop skill, installer",
    status: "next",
  },
  {
    id: "M2",
    title: "Skill platform",
    detail: "vyera add, authoring guide, themes, brand kit, preview",
    status: "later",
  },
  {
    id: "M3",
    title: "Skill library",
    detail: "About nine first-party skills, a licensed sound library, the gallery",
    status: "later",
  },
  {
    id: "M4",
    title: "Style learning",
    detail: "Turn your own references into a theme; script-to-film",
    status: "later",
  },
];

export const statusLabel: Record<MilestoneStatus, string> = {
  now: "In progress",
  next: "Up next",
  later: "Planned",
};
