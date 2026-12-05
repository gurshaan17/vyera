# Vyera

**Open-source, local-first video editing for AI agents.** Give your agent (Claude Code, Claude
Desktop, Codex or any MCP client) a raw clip and a skill name. You get back a finished vertical
short with tight cuts, word-timed captions, motion graphics, sound and camera moves. Everything
is made on your own computer.

- **Free and open.** Apache-2.0 engine. Every skill is free. No account, no credits.
- **Local-first.** Your footage never leaves your machine.
- **Agent-native.** Your agent reads a compact transcript and one contact-sheet image, not the
  video, so token use stays low.
- **Restyle without re-editing.** Edit decisions are kept separate from the look, so the same cut
  can be re-rendered in any theme.
- **Write your own look.** A theme is one file and a skill is one folder. Neither needs changes
  to the core.

> **Status: pre-alpha.** The repository is scaffolded and Milestone 0 (technical spikes) is next.
> Nothing below the "Develop" section works yet. See [`docs/SPEC.md`](docs/SPEC.md) for the full
> design.

## Quick start (planned for Milestone 1)

```sh
npx vyera init           # install the engine, register the MCP server, run doctor
vyera add backdrop       # optional: add more skills
```

Restart your AI app, then:

```
/backdrop ~/Desktop/take1.mov
```

or just ask: _"make take1.mov into a short with the backdrop skill"_. Revise by talking:
_"make that word orange"_, _"drop the music"_, _"go back two versions"_.

Output: `take1.vyera/` with the MP4, captions (`.srt`), a cover frame and the editable project.

## Develop

Requires Node ≥ 20, pnpm 10 and ffmpeg on your PATH.

```sh
pnpm install
pnpm build
pnpm test
pnpm lint
pnpm vyera doctor        # run the CLI from source
```

## Repository layout

```
packages/
  schema/   @vyera/schema: project JSON schema and validators (the contract)
  core/     @vyera/core: engine library (analysis → edit → render)
  cli/      vyera: command line, a thin adapter over core
  mcp/      @vyera/mcp: MCP server, a thin adapter over core
skills/
  base/     shared foundation skill that other skills extend
  backdrop/ MVP skill: an oversized word behind the speaker, plus captions
website/    vyera.dev: Astro static site (pnpm site:dev)
docs/       specification, spike reports, authoring guides
examples/   fixture clips and expected outputs
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Skills and themes are the easiest way to contribute.

## Licence

Code: [Apache-2.0](LICENSE). Bundled assets carry their own open licences, recorded in each
skill's `manifest.json`.
