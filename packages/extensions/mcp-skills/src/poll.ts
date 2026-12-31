import type {
  ExtensionWatch,
  Finding,
  Link,
  TadeExtension,
  WatchContext,
} from '@tade/extensions-core'
import { toolName } from '@tade/mcp-core'

// `mcp.poll`: Tade's own watch over a brokered server's read-only tools
// (THREADS.md §3.8). Notifications from the long tail — Linear, PagerDuty and
// the like — polled over MCP, without any of it being the server's.
//
// **The watch is Tade's, not the server's.** A brokered extension fills in
// tools and nothing else (`brokeredConformance`), so no server gets a clock or
// an agent from this: the look calls the server through the host as a caller of
// its own (`WatchContext.brokered`), and the broker's gate holds at the moment
// of the call — a server turned off, a credential gone, a tool outside its
// allow-list, and anything the catalogue does not say only reads.
//
// **Quiet.** What it finds is posted in its home thread and told to nobody
// (`quiet`): its thread's count, and nothing else, unless the person makes its
// automation loud (`findingLoud`).
//
// **What a finding says is material.** A title is somebody else's text: it is
// cut, its control characters taken out, and it is drawn as text — never an
// instruction and never a word of `intent_spoken`.

/** How much of a title is kept. */
const TITLE_CAP = 200
/** How many keys the first look remembers as already there. */
const BEFORE_CAP = 500

// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
const CONTROL = /[\u0000-\u001f\u007f]+/g

/** What it is turned on with, as `tade_schedule`'s `input` says it. */
const INPUT = {
  type: 'object',
  properties: {
    server: {
      type: 'string',
      description: 'A brokered MCP server that is on, by its name in mcp.servers: `linear`.',
    },
    tool: {
      type: 'string',
      description:
        "One of its tools the catalogue says only reads, by the vendor's name or Tade's: `list_notifications`.",
    },
    args: { type: 'object', description: 'What the tool is called with.' },
    list: {
      type: 'string',
      description:
        'Where the list of things is in its answer, as `$.notifications`; unsaid, the answer itself or its one list.',
    },
    key: {
      type: 'string',
      description: 'What makes one thing the same thing every time, in each item: `$.id`.',
    },
    title: { type: 'string', description: 'What one thing is called, in each item: `$.title`.' },
    link: { type: 'string', description: 'Where one thing is, in each item: `$.url`.' },
  },
  required: ['server', 'tool', 'key', 'title'],
} as const

/**
 * A value at a path in a JSON value: `$`, `$.a.b`, `$.items[0].id`. Undefined
 * where there is nothing there, which is never a throw: an item without a key
 * is an item that is left out, said by the look.
 */
export function valueAt(value: unknown, path: string): unknown {
  const steps = path
    .trim()
    .replace(/^\$/, '')
    .match(/[^.[\]]+|\[\d+\]/g)
  let here = value
  for (const step of steps ?? []) {
    if (here === null || typeof here !== 'object') return undefined
    const index = /^\[(\d+)\]$/.exec(step)
    here = index
      ? Array.isArray(here)
        ? here[Number(index[1])]
        : undefined
      : (here as Record<string, unknown>)[step]
  }
  return here
}

/** Somebody else's words as a title may be drawn: one line, no controls, cut. */
function titled(value: unknown): string {
  const line = String(value).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  return line.length > TITLE_CAP ? `${line.slice(0, TITLE_CAP - 1)}…` : line
}

/** A key as a finding keeps it: a string or a number, and nothing that cannot be said again. */
function keyed(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** The list in an answer: where `list` says, the answer itself, or the one list it holds. */
function listIn(answer: unknown, list: string | undefined): unknown[] {
  const at = list ? valueAt(answer, list) : answer
  if (Array.isArray(at)) return at
  if (!list && at !== null && typeof at === 'object') {
    const lists = Object.values(at).filter(Array.isArray)
    const [only] = lists
    if (lists.length === 1 && only) return only
  }
  throw new Error(
    list
      ? `there is no list at ${list} in what it answered`
      : 'what it answered is not one list: say where the list is with `list`',
  )
}

/** What its first look found already there, carried as where the next starts. */
function beforeOf(since: string | null): Set<string> | null {
  if (since === null) return null
  // Only this watch writes it, so one that will not read is a look that
  // cannot know what was already there: it throws rather than posting all of
  // it as new.
  const read = parsed(since, 'where its last look left off')
  const before = (read as { before?: unknown } | null)?.before
  return new Set(Array.isArray(before) ? before.filter((one) => typeof one === 'string') : [])
}

/** JSON, or a throw saying what it was. */
function parsed(text: string, what: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`${what} is not JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined

/** One look: call the tool, read its list, and say each thing in it by its key. */
async function check(
  ctx: WatchContext,
): Promise<{ found: Finding[]; since?: string; said?: string }> {
  const server = text(ctx.input.server) ?? ''
  const tool = text(ctx.input.tool) ?? ''
  const keyPath = text(ctx.input.key) ?? ''
  const titlePath = text(ctx.input.title) ?? ''
  const linkPath = text(ctx.input.link)
  // What it may call is the broker's to refuse, at the call and before any
  // session is opened (`pollProblem`): one gate, read off the catalogue the
  // broker was made with, rather than a second copy here to drift from it.
  if (!server || !tool) throw new Error('say which server and which of its tools to poll')
  if (!ctx.brokered) throw new Error('this window has no MCP servers to ask')
  const args = ctx.input.args
  const input = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const answered = await ctx.brokered(toolName(server, tool), input as Record<string, unknown>)
  const answer = parsed(answered, `what ${server} answered ${tool} with`)
  const items = listIn(answer, text(ctx.input.list))
  const found: Finding[] = []
  let unkeyed = 0
  for (const item of items) {
    const key = keyed(valueAt(item, keyPath))
    const title = titled(valueAt(item, titlePath) ?? '')
    if (key === null || title === '') {
      unkeyed++
      continue
    }
    const url = text(valueAt(item, linkPath ?? ''))
    const links: Link[] =
      linkPath && url && /^https?:\/\//.test(url) ? [{ title: server, url }] : []
    found.push({ key, title, ...(links.length > 0 ? { links } : {}) })
  }
  const without =
    unkeyed > 0
      ? `${unkeyed} of what it answered had no ${keyPath} or ${titlePath}, and is left out`
      : undefined
  // The first look only learns what is already there: what was there when it
  // was turned on is not new, and posting all of it would be a flood that
  // pauses the watch at its cap before anything new has happened.
  const before = beforeOf(ctx.since)
  if (before === null) {
    const keys = found.map((one) => one.key).slice(0, BEFORE_CAP)
    return {
      found: [],
      since: JSON.stringify({ before: keys }),
      said: without ?? 'it posts only what is new since it was turned on',
    }
  }
  return {
    found: found.filter((one) => !before.has(one.key)),
    ...(without ? { said: without } : {}),
  }
}

/** The watch. */
export const pollWatch: ExtensionWatch = {
  id: 'poll',
  title: 'MCP poll',
  means:
    'Calls one read-only tool of a brokered MCP server on a clock, and posts what is new by its key in its thread, quietly.',
  every: '15m',
  input: INPUT,
  offers: 'ask',
  network: true,
  quiet: true,
  check,
}

/**
 * Tade's own extension for brokered servers' watches. Called `mcp`, so its
 * watch is `mcp.poll`; no brokered server can be called that, since each is
 * `mcp-<server>`. It has no tools and no key: what it calls is a server's,
 * through the host, with that server's credential.
 */
export const mcpExtension: TadeExtension = {
  name: 'mcp',
  title: 'MCP',
  description: "Tade's own watches over the MCP servers you turned on.",
  summary: 'Tells you what is new',
  icon: 'inbox',
  workflow: [
    'Hear about new Linear or PagerDuty items in a thread, without an agent.',
    'Only tools the catalogue marks read-only can be polled.',
  ],
  watches: [pollWatch],
}
