import { WORKER_ENV, type WorkerSpec } from '@tade/harnesses-core'
import { TOOL_WAIT_MS } from '@tade/harnesses-core/agent-tools'

// How Claude Code is started as the conversation Tade draws itself — the
// orchestrator's: its command line and its environment. The process, the
// protocol and the signals are `ClaudeAdapter.start()`'s; this is only what
// it is started with, so a test can hold the line without a `claude`.

/**
 * How long Claude Code waits on an MCP server, said to every `claude` Tade
 * starts: the orchestrator's, and every agent's.
 *
 * **Connecting** (`MCP_TIMEOUT`) defaults to thirty seconds, and a server that
 * misses it is given up on for the whole session — never retried — so every
 * one of its tools reads "No such tool available" until the process starts
 * again. Tade's own tool server is `node` on a `.ts` file, which answers in a
 * fifth of a second on an idle machine and took 41, 54 and 48 seconds on one
 * at a load average of a hundred and more (2026-10-29): the orchestrator spent
 * whole sessions with none of its tools. Three minutes outlasts that, and a
 * first turn only waits on it while the server has not answered.
 *
 * **A call** (`MCP_TOOL_TIMEOUT`) may take a long time, because some of Tade's
 * run a suite or wait on a person: longer than Claude Code waits by default,
 * and longer than any of them may run (`TOOL_WAIT_MS`).
 */
export const MCP_WAITS = {
  MCP_TIMEOUT: String(3 * 60_000),
  MCP_TOOL_TIMEOUT: String(TOOL_WAIT_MS),
} as const

/**
 * None of claude.ai's own connectors (Gmail, Calendar, Drive, …), said to every
 * `claude` Tade starts: the orchestrator's, and every agent's. Signed in with
 * a subscription, Claude Code fetches the account's connectors and connects
 * each one at start; nothing Tade starts uses them, a phone-only sign-in left
 * three saying "did not connect (needs-auth)" at every orchestrator start, and
 * a connected one is tools and tokens in every request. Tade's own server comes
 * by `--mcp-config` and is not one of them. This narrows what a run gets and
 * nothing else: the person's own settings are untouched, and a `claude` they
 * start themselves still loads every connector. Claude Code reads the variable
 * itself (2.1.325: `ENABLE_CLAUDEAI_MCP_SERVERS` falsy is the opt-out, the
 * same one its own sandboxed runs set), and `claude mcp list` shows it.
 */
export const NO_CLAUDE_AI_CONNECTORS = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } as const

/** Each command starts where the run does, whatever the one before moved to: Claude Code's own setting. */
export const STAYS_PUT = { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' } as const

/**
 * Claude Code's built-in chart plugin, turned off for the orchestrator's line
 * alone, through the settings it is handed for that run: the person's own
 * settings, their own `claude` and every agent keep it.
 *
 * Its one line in the system prompt ("If a tool named mcp__easel__chart is
 * available…") comes and goes from one start to the next behind a switch
 * Claude Code fetches remotely, and the orchestrator renders its prompt on
 * every request (`SNAPSHOT_OPTION`), so each flip is a new prefix and the
 * whole conversation is written to the cache again: from 2.1.334 on, 11 times
 * and 4.9 million tokens on 3 December 2026. Nothing it offers is used — the
 * tool itself was never declared to the orchestrator. Off, the line is never
 * there (2.1.336, ten starts each way on a copy of the account, against a
 * stand-in model). An older Claude Code ignores a plugin it does not have.
 */
export const NO_CHART_PLUGIN = JSON.stringify({
  enabledPlugins: { 'cc-plugin-easel@builtin': false },
})

/** The option that stops Claude Code pinning the system prompt, where it has one. */
export const SNAPSHOT_OPTION = '--system-prompt-snapshot'

export interface HeadlessLaunch {
  /** MCP config files: the orchestrator's own tools, and anything else it was given. */
  mcp: readonly string[]
  session: string
  /** Whether the conversation already exists, so it is taken up rather than made. */
  going: boolean
  model: string | null
  effort: string | null
  instructions: string | null
  plugin: string | null
  /** Whether the Claude Code here takes `SNAPSHOT_OPTION` (`optionsOf`). */
  snapshot: boolean
  /** What keeps it from running bare, where the Claude Code here offers it (`notBare`). */
  notBare: readonly string[]
  /** Whatever the adapter was configured to pass every launch. */
  extra: readonly string[]
  /**
   * None of Claude Code's own tools — no shell, no files — and only the MCP
   * servers it is handed (`WorkerSpec.ownTools`): `--tools ""`.
   */
  ownTools?: false
}

/** The option that says which of Claude Code's own tools a run has; `""` is none. */
export const TOOLS_OPTION = '--tools'

/**
 * The orchestrator's line.
 *
 * **A conversation whose id never changes must not pin what it was first
 * told.** Claude Code records the system prompt on a conversation's first
 * request (`prompt_snapshot`) and sends that record on every later request and
 * every resume, whatever a later launch passes, until the conversation is
 * compacted. The orchestrator is one session for good (`sessionIdFor`), and
 * Tade writes its instructions — notes, the queue's rules — fresh every time
 * the window opens, so nothing that changed reached the model. `off` renders
 * the prompt again on every request. Its cost is one uncached turn whenever
 * the prompt did change, which is the point — and why nothing that differs
 * every start may be in it: the briefing goes at the end of the conversation
 * (`told.ts`).
 */
export function headlessArgs(launch: HeadlessLaunch): string[] {
  return [
    // Several values each, so first: last, they would swallow what follows.
    ...(launch.mcp.length > 0 ? ['--mcp-config', ...launch.mcp] : []),
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    // Whole messages and the pieces as they arrive: the window draws a
    // reply as it is written.
    '--verbose',
    '--include-partial-messages',
    // The same conversation every time: made under this id once, and
    // taken up again every time after.
    ...(launch.going ? ['--resume', launch.session] : ['--session-id', launch.session]),
    // Only where it is offered: an older Claude Code refuses an option it does
    // not know, and an orchestrator that never starts is worse than one that
    // remembers its first prompt.
    ...(launch.snapshot ? [SNAPSHOT_OPTION, 'off'] : []),
    // And no line in it that comes and goes between starts. Before what the
    // adapter was configured to pass, so a `--settings` of somebody's own
    // comes later and has the last word.
    '--settings',
    NO_CHART_PLUGIN,
    // Only where it is offered too. Never over one somebody asked for.
    ...launch.notBare,
    ...(launch.ownTools === false ? [TOOLS_OPTION, ''] : []),
    '--permission-mode',
    'bypassPermissions',
    ...(launch.model ? ['--model', launch.model] : []),
    ...(launch.effort ? ['--effort', launch.effort] : []),
    ...(launch.instructions ? ['--append-system-prompt-file', launch.instructions] : []),
    ...(launch.plugin ? ['--plugin-dir', launch.plugin] : []),
    ...launch.extra,
  ]
}

/**
 * What a headless run is told about itself, on top of the account's
 * environment, with what its caller passed (`spec.env`) winning — but for one
 * thing.
 *
 * **Every tool is declared whole, every request** (`ENABLE_TOOL_SEARCH=false`).
 * With tool search on, Claude Code writes a tool's description and schema
 * down the first time it loads one (`deferred_tools_record`) and declares it
 * from that record for the rest of the conversation: a new process serving a
 * changed tool writes nothing new, and neither does loading it again, and the
 * snapshot option does not reach it. So the orchestrator kept a
 * `tade_queue_change` with no `after` and no `retell`, and changed queued work
 * the only way it could see — removing it and planning it again, under a new
 * name each time. Inline, the tools are what the server says today, Tade's
 * and its extensions' and the person's own servers', all of them in every
 * request's prefix and cached between turns. What they cost goes stale with
 * every tool added, so measure it rather than trust a figure: a first turn's
 * input, cache-write and cache-read tokens (stream-json `usage`), minus the
 * same with `--strict-mcp-config` and no servers. Set last, because
 * `spec.env` is the window's whole environment and a value inherited from
 * wherever Tade was opened would quietly undo it.
 *
 * **And none of another run's supervision.** The account is the window's
 * environment too, so Tade opened from inside an agent hands this run that
 * agent's channel, its approval mode and its extension tools. The caller can
 * leave them out of `spec.env` (`toolEnv` does), but that only stops it
 * adding them, so they are dropped here. A headless run has no channel to
 * name: it has no hooks and not this adapter's server.
 *
 * **And none of claude.ai's connectors** (`NO_CLAUDE_AI_CONNECTORS`), set last
 * for the same reason as tool search.
 *
 * **A command's `cd` is its own** (`STAYS_PUT`): carried to the next call, it
 * told the model where it now was 108 times on 3 December, and again at every
 * start, since a start is always in `spec.cwd`. Whoever set it keeps theirs.
 */
export function headlessEnv(account: NodeJS.ProcessEnv, spec: WorkerSpec): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...account }
  for (const inherited of [WORKER_ENV.socket, WORKER_ENV.approvals, WORKER_ENV.tools]) {
    delete env[inherited]
  }
  env[WORKER_ENV.run] = spec.run
  env[WORKER_ENV.task] = spec.task
  Object.assign(env, MCP_WAITS)
  if (spec.extras?.tools) env[WORKER_ENV.tools] = spec.extras.tools
  return {
    ...STAYS_PUT,
    ...env,
    ...spec.env,
    ENABLE_TOOL_SEARCH: 'false',
    ...NO_CLAUDE_AI_CONNECTORS,
  }
}

/** One tool server as a session's `system/init` line says it stands. */
export interface ServerState {
  name: string
  /** Claude Code's own word: `connected`, `pending`, `failed`, `needs-auth`… */
  status: string
}

/**
 * The tool servers a `system/init` line lists, and how each stands — or none,
 * for a line that lists none or lists them in a shape this does not know.
 *
 * Every turn begins with one, and it is the only place Claude Code says that
 * it gave up on a server: the session goes on without that server's tools and
 * says nothing else until the model reaches for one and is told there is no
 * such tool.
 */
export function serversIn(event: Record<string, unknown>): ServerState[] {
  const listed = event.mcp_servers
  if (!Array.isArray(listed)) return []
  return listed.flatMap((one) => {
    const server = one as { name?: unknown; status?: unknown }
    return typeof server?.name === 'string' && typeof server.status === 'string'
      ? [{ name: server.name, status: server.status }]
      : []
  })
}

/**
 * Whether a server's tools are missing from the session: anything but up or
 * still coming up. `pending` is not down — the next line says how it went.
 */
export function serverDown(state: ServerState): boolean {
  return state.status !== 'connected' && state.status !== 'pending'
}
