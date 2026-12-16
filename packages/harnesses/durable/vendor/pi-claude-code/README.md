# pi-claude-code, vendored

Armin Ronacher's `@earendil-works/pi-claude-code` (MIT, `LICENSE` beside this file): a pi-ai provider that
reaches Claude through the Claude Code CLI a person is signed in to, so a Claude Pro or Max plan pays.

Taken from commit `d5b5e04c314d3452d357174d16d10dda34daa2d2` with Ultimate's patch applied
(`~/ultimate/patches/@earendil-works__pi-claude-code@0.1.0.patch` at Ultimate `707e2bdb`, MIT, Daniel
Griesser): retries on a reset connection, a Fable 5.2 context window, a probe that exits early no longer
crashing the host, no `kill(-1)`, and the replay fixes listed in Ultimate's `pnpm-workspace.yaml`.

Why vendored rather than a dependency:

- it is published only on GitHub, ships TypeScript, and Node will not strip types under `node_modules`;
- `tade-sh` is installed with npm, where a pnpm patch never applies;
- the trial needs Ultimate's fixes.

Tade's own changes: every file starts `// @ts-nocheck` (it is not held to Tade's compiler settings), and the
constructors' parameter properties are written out, so Node can strip the types. `index.ts`, pi's own
extension entry, is left out. Upgrading means taking upstream again and reapplying both.
