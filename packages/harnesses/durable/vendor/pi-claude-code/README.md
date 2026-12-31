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

Tade's own changes:

- every file starts `// @ts-nocheck` (it is not held to Tade's compiler settings), and the constructors'
  parameter properties are written out, so Node can strip the types;
- `index.ts`, pi's own extension entry, is left out;
- the status check in `claude-cli.ts` (Tade `dfb3ba0a8`, held by `test/status.test.ts`): a good
  `claude auth status` answer is reused (`READY_STATUS_TTL_MS`) and stands while it is asked again in the
  background (`KNOWN_GOOD_MS`); with none, it is retried with backoff (`STATUS_ATTEMPTS`,
  `STATUS_BACKOFF_MS`) under a 60 s deadline (`STATUS_TIMEOUT_MS`); `captureProcess` runs its child in a
  process group of its own and says a deadline as `CaptureTimeout` rather than a bare SIGKILL; and every
  check that did not answer is told to `onStatusTrouble`, which `src/heal.ts` declares a harness fault.
- `captureProcess` waits for its child's output to close after the exit, for `OUTPUT_GRACE_MS` at most
  (held by `test/status.test.ts`): an answer still unread at the exit was taken for none.
- one process holding many agents (the agent host, `src/host.ts`): `createClaudeCodeProvider(fixed)` takes
  one agent's own environment — its `CLAUDE_CONFIG_DIR`, and `PI_CLAUDE_CODE_CWD`, the folder `stream.ts`
  starts `claude` in — laid over the process's for every check and request, and
  `MAX_CACHED_CLAUDE_PROCESSES` is read from `PI_CLAUDE_CODE_WARM` (at least upstream's 2).
- a tool called under a misspelt or doubled prefix (`mcp_pi__checks_run` for `mcp__pi__checks_run`,
  `mcp__pi__mcp__pi__read` for `mcp__pi__read`) resolves to
  the offered tool it names, never to a name itself offered (`piToolName` in `stream.ts`, held by
  `test/tool-name.test.ts`), rather than Pi Durable answering `tool_unavailable` for a tool it has.
- a sign-in that went says the line for the folder it is in (`loginHint` in `claude-cli.ts`): plain
  `claude auth login` signs in another one.
- a model is asked for by its exact id and never by an alias (`exactRoute` in `model-catalog.ts`): `opus`
  moved from 5.5 to 5.6 under agents told to run 5.5. An account's own models, one newer than Pi's catalog
  included, are made with `claudeModel`, whose `route` `stream.ts` asks for; which older ones think
  adaptively is read from Pi's catalog.
- the model list is asked with `initialize` and no message after it (`discoverClaudeModels`), so asking can
  never be a turn.
- a history replayed with no snapshot of Claude Code's own system messages (a model changed, a conversation
  from before snapshots) is sent in the order that snapshot gives every later request (`rewriteInitialRequest`,
  held by `test/replay-order.test.ts`): sent as it came, the next request missed the whole cached history.
- the last cache marker is never on a system message at the end (`setReplayCacheBreakpoints`, held by
  `test/replay-order.test.ts`): after midnight Claude Code says the new date there on every request, and
  what was written up to it was read back by none, so every request wrote its last turn twice.

Upgrading means taking upstream again and reapplying all of them.
