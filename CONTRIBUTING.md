# Contributing to Vyera

Thanks for helping. Vyera is early, so the spec ([docs/SPEC.md](docs/SPEC.md)) is the source of
truth. Open an issue to discuss changes to it before sending large PRs.

## Ground rules

- **The schema is the contract.** Changes to `packages/schema` need a version bump and migration
  notes.
- **Logic lives in `packages/core`.** The CLI and the MCP server only parse input, call core and
  format the output.
- **Local-first.** No code path may send media, transcripts or file paths over the network.
- **Licences.** Every asset (font, SFX, music, image) must be OFL, CC0, CC-BY or similarly
  permissive. Record it in the skill's `manifest.json` under `assetLicenses`, with its source.
- **Original work only.** Don't reuse other products' skill names, slogans, assets or visual
  identity.

## Workflow

```sh
pnpm install
pnpm build && pnpm test && pnpm lint
```

Use small, focused commits and PRs. Add tests for behaviour changes.

## Writing skills and themes

A full authoring guide will follow Milestone 1. In short, a theme is a JSON file that `extends`
another theme, and a skill is a folder with `manifest.json`, `SKILL.md`, `templates/`, `themes/`
and `assets/`. See spec §7.
