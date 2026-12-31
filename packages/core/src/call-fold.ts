// What is made of tool calls once each is in words (`call-words.ts`): how a stretch of them folds
// into one grey line (`runSummary`: `Read 20 files, searched 12 times, wrote m.ts`), which calls
// stand alone instead, and the figures a turn is said in (`took`, `tokensSaid`).
//
// Its own file because this half is what the away view's page runs: its copy is `call-words.js` in
// `@tade/web`'s assets, because a browser cannot import a `.ts` file, and
// `test/call-words-client.test.ts` there runs the same calls through both and holds them to the
// same words. What only the machine says stays in `call-words.ts`, so no phone downloads it.
//
// Pure: calls in, words out. No clock, no `node:`.

/** How a call reads: a command run, a file read, written or edited, a search, Tade, or a tool. */
export type CallKind =
  'run' | 'read' | 'edit' | 'write' | 'search' | 'list' | 'fetch' | 'tade' | 'other'

/** How a call reads, by its tool's name — pi's own, and the names other agents give the same kinds. */
export function kindOf(tool: string): CallKind {
  const name = tool.toLowerCase()
  if (name.startsWith('tade_') || name.startsWith('mcp__tade')) return 'tade'
  if (['bash', 'execute', 'shell', 'powershell', 'exec'].includes(name)) return 'run'
  if (name === 'read' || name === 'view') return 'read'
  if (['edit', 'delete', 'move', 'multiedit', 'patch'].includes(name)) return 'edit'
  if (name === 'write' || name === 'create') return 'write'
  if (['search', 'grep', 'find', 'glob'].includes(name)) return 'search'
  if (name === 'ls' || name === 'list') return 'list'
  if (name === 'fetch' || name === 'webfetch') return 'fetch'
  return 'other'
}

export interface Words {
  /** The tool's name as `● Name(arg)` says it. */
  name: string
  /** Its key argument, short. */
  arg: string
  /** While it runs: `Running the related checks on woken.test.ts`. */
  doing: string
  /** Once it ran: `Ran the related checks on woken.test.ts`. */
  did: string
  /** How it counts in a fold, where a command turns out to be a read, a search or a listing. */
  kind?: CallKind
}

/** The last part of a path: `woken.test.ts`, not the folders it sits in. */
export function base(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  if (trimmed === '' || trimmed === '.' || trimmed === '~') return path || '.'
  return trimmed.split('/').at(-1) ?? trimmed
}

// ── A stretch of calls ────────────────────────────────────────────────────────

/** What a stretch of calls is folded from: each call's kind, its words, and whether it runs. */
export interface CallCounted {
  kind: CallKind
  words: Words
  state: 'running' | 'ok' | 'failed'
}

const VERBS: Record<CallKind, { did: string; one: string; many: string }> = {
  run: { did: 'Ran', one: 'command', many: 'commands' },
  read: { did: 'Read', one: 'file', many: 'files' },
  edit: { did: 'Edited', one: 'file', many: 'files' },
  write: { did: 'Wrote', one: 'file', many: 'files' },
  search: { did: 'Searched', one: 'time', many: 'times' },
  list: { did: 'Listed', one: 'folder', many: 'folders' },
  fetch: { did: 'Fetched', one: 'page', many: 'pages' },
  tade: { did: 'Called', one: 'Tade tool', many: 'Tade tools' },
  other: { did: 'Used', one: 'tool', many: 'tools' },
}

/** The past-tense verb a call of a kind is said with, laid out: `Ran`, `Read`. */
export function didOf(kind: CallKind): string {
  return VERBS[kind].did
}

/** How a call counts in a fold: a command that only read a file is a read. */
const countedAs = (call: CallCounted): CallKind => call.words.kind ?? call.kind

/**
 * Whether a call is drawn as a block of its own (`● Write(PLAN.md)` with what it came to under
 * `⎿`) rather than counted in the grey line of routine work: what it wrote, and what Tade's own
 * tools and the extensions' did — asked, handed over, checked, reviewed. Reading, searching,
 * running and editing are how the work gets done, and fold.
 */
export function standsAlone(call: Pick<CallCounted, 'kind'>): boolean {
  return call.kind === 'write' || call.kind === 'tade' || call.kind === 'other'
}

/**
 * What a run of calls did, in one phrase of words: one call by what it was for (`Searched for
 * "login" in src`), several by count, the one file named where there is one (`Read draw.ts, ran
 * 3 commands`). Never a raw command line: that is what opening it is for.
 */
export function runSummary(calls: readonly CallCounted[]): string {
  const first = calls[0]
  if (calls.length === 1 && first) {
    return first.state === 'running' ? first.words.doing : first.words.did
  }
  const groups = new Map<CallKind, CallCounted[]>()
  for (const call of calls)
    groups.set(countedAs(call), [...(groups.get(countedAs(call)) ?? []), call])
  return [...groups]
    .map(([kind, group], i) => {
      const verb = VERBS[kind]
      const did = i === 0 ? verb.did : verb.did.charAt(0).toLowerCase() + verb.did.slice(1)
      const files = new Set(group.map((call) => base(call.words.arg)).filter(Boolean))
      const named = ['read', 'edit', 'write'].includes(kind) && files.size > 0 && files.size <= 2
      if (named) return `${did} ${[...files].join(' and ')}`
      const n = group.length
      return `${did} ${n} ${n === 1 ? verb.one : verb.many}`
    })
    .join(', ')
}

// ── Figures a turn is said in ─────────────────────────────────────────────────

/**
 * A span of time as people say it: `45s`, `3m 12s`, `1h 4m`. Seconds under an hour, because a
 * turn's minutes without them sit still while it works; not `duration` (`runtime.ts`), which
 * rounds `3m 12s` to `3m` for the same reason the window's lists want it there.
 */
export function took(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** Tokens as people read them: `950`, `41k`, `1.2M`. */
export function tokensSaid(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return `${n}`
}
