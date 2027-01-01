import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { DatabaseSync } from 'node:sqlite'
import { apply, type Op } from '@earendil-works/chord/delta'
import {
  foundBy,
  NO_WORK,
  type WorkAsk,
  type WorkAsked,
  type WorkEvent,
  type WorkFind,
  type WorkItem,
  type WorkPage,
  withoutSkill,
} from '@tade/harnesses-core'
import { ASK } from './ask.ts'
import { resultSaid, textOf } from './signals.ts'

// A durable agent's own words and work, read out of its Pi Durable store rather than a copy.
//
// The store is the conversation: every entry is committed before anything is shown, and what is
// being written right now is the `pi.live` document beside them. So a page on a phone or the Desk
// reads exactly what the agent has, paged back by entry, and the words of an answer still being
// written arrive as they are written (`parts`) — no screen, no record kept beside it.
//
// **Read-only, beside the one writer.** The agent host holds the store open for writing; this opens
// the file with SQLite's own read-only mode, which WAL lets read beside a writer, and closes it
// again after each ask. Pi Durable's own `SqliteStorage.open` runs its migrations, which a read-only
// connection cannot, so the few tables read here are read with SQL — the shape its schema version 3
// stores (`SCHEMA`), checked before anything is read: a store of another version is said, never
// guessed at.
//
// **A number is a place.** An entry's id times `PER`, plus which of its events it is; `THROUGH`
// is "all of that entry". Ids only grow, so a number means the same to every reader and after
// every restart. Words being written belong to the generation task writing them, whose id is
// below its answer's: they are numbered inside that task's own span, by how far they have got, so
// a page that carries on from a number is handed them again only once they grew, and the answer,
// when it lands, replaces them by name (`message`).

/** Events one entry can hold, and the numbers one entry takes. */
export const PER = 4096
const THROUGH = PER - 1
/** How many characters of words being written move their number on by one. */
const STEP = 64
/** Where in a generation's span its thinking and its answer are numbered, and how far each goes. */
const THOUGHT_AT = 1
const REPLY_AT = 2048
const SPAN = 2046
/** How many entries one ask reads at most. */
const ROWS = 2_000
/** How long a read waits for the writer's lock, which in WAL it rarely needs. */
const BUSY_MS = 2_000
/** The schema version of Pi Durable's SQLite store this reads (`CURRENT_SQLITE_SCHEMA_VERSION`). */
export const SCHEMA = 3
/** The conversation a task's agent talks in: the store's root. */
const ROOT = 1

export interface Row {
  id: number
  record: string
}

/** What a store says is being written now, past its entries. */
export interface Live {
  /** The generation task writing, which names its answer. */
  task: number
  thought: string
  reply: string
  /** How many calls it has gone on to write: words before one are whole. */
  calls?: number
}

const require = createRequire(import.meta.url)
let sqlite: typeof import('node:sqlite') | null = null

/**
 * `node:sqlite`, loaded the first time a store is read rather than when this file is imported.
 * On Node 22 loading it prints an ExperimentalWarning to stderr, once per process — and every `tade`
 * command imports this file, so a static import put that line in front of what each one says, and
 * in the middle of the window's drawing. Loaded here, it is only loaded by a read, and that one
 * warning, which is about Node and not about anything a person did, is not passed on; any other
 * warning raised while it loads is.
 */
function loadSqlite(): typeof import('node:sqlite') {
  if (sqlite) return sqlite
  const emit = process.emitWarning
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const type = typeof rest[0] === 'string' ? rest[0] : (rest[0] as { type?: string })?.type
    const text = typeof warning === 'string' ? warning : warning.message
    if (type === 'ExperimentalWarning' && /SQLite/.test(text)) return
    ;(emit as (...args: unknown[]) => void).call(process, warning, ...rest)
  }) as typeof process.emitWarning
  try {
    sqlite = require('node:sqlite') as typeof import('node:sqlite')
  } finally {
    process.emitWarning = emit
  }
  return sqlite
}

/** A store, open for one ask. */
export class Store {
  readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new (loadSqlite().DatabaseSync)(path, { readOnly: true, timeout: BUSY_MS })
  }

  close(): void {
    this.db.close()
  }

  version(): number | null {
    try {
      const row = this.db.prepare('SELECT version FROM durable_schema WHERE singleton = 1').get() as
        | { version: number }
        | undefined
      return row?.version ?? null
    } catch (err) {
      // No schema table yet: a store whose first open has not got that far. Anything else — a file
      // that is no database, one that cannot be read — is said, never taken for no work.
      if (/no such table/.test((err as Error).message)) return null
      throw err
    }
  }

  /** The newest submission for a Tade request id, including a retry's `~n` suffix. */
  submission(requestId: string): { status: string; entry: number | string | null } | null {
    const row = this.db
      .prepare(
        `SELECT status, json_extract(record, '$.entry') AS entry FROM submissions
         WHERE conversation_id = ? AND (request_id = ? OR request_id LIKE ?)
         ORDER BY id DESC LIMIT 1`,
      )
      .get(ROOT, requestId, `${requestId}~%`) as
      | { status: string; entry: number | string | null }
      | undefined
    return row ?? null
  }

  /** Whether `id` is a generation's task: words it wrote while it ran were numbered by it. */
  generation(id: number): boolean {
    return (
      this.db
        .prepare("SELECT 1 AS one FROM tasks WHERE id = ? AND kind = 'pi.generation'")
        .get(id) !== undefined
    )
  }

  /** Which conversation this is: its first entry, so a store written again is another. */
  record(): string {
    const row = this.db
      .prepare('SELECT record FROM entries WHERE conversation_id = ? ORDER BY id ASC LIMIT 1')
      .get(ROOT) as Row | undefined
    if (!row) return ''
    return createHash('sha256').update(row.record).digest('base64url').slice(0, 16)
  }

  /** Entries after `id`, oldest first. */
  after(id: number, limit: number): Row[] {
    return this.db
      .prepare(
        'SELECT id, record FROM entries WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?',
      )
      .all(ROOT, id, limit) as unknown as Row[]
  }

  /** Entries before `id`, newest first. */
  before(id: number, limit: number): Row[] {
    return this.db
      .prepare(
        'SELECT id, record FROM entries WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?',
      )
      .all(ROOT, id, limit) as unknown as Row[]
  }

  one(id: number): Row | undefined {
    return this.db
      .prepare('SELECT id, record FROM entries WHERE conversation_id = ? AND id = ?')
      .get(ROOT, id) as Row | undefined
  }

  /** A conversation document as it stands: its newest base, with every change after it. */
  doc(kind: string): Record<string, unknown> | null {
    const found = this.db
      .prepare(
        `SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation' AND owner_id = ?
         AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      )
      .get(kind, ROOT) as { id: number } | undefined
    if (!found) return null
    const base = this.db
      .prepare(
        `SELECT seq, content FROM document_revisions WHERE document_id = ? AND kind = 'base'
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(found.id) as { seq: number; content: string } | undefined
    if (!base) return null
    let value = JSON.parse(base.content) as unknown
    const tail = this.db
      .prepare(
        `SELECT content FROM document_revisions WHERE document_id = ? AND kind = 'delta' AND seq > ?
         ORDER BY seq ASC`,
      )
      .all(found.id, base.seq) as { content: string }[]
    for (const one of tail) value = apply(value, JSON.parse(one.content) as Op[])
    return isObject(value) ? value : null
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What one entry holds of the work, oldest first: at most `PER - 1` events. */
export function entryItems(record: string): WorkItem[] {
  let entry: Record<string, unknown>
  try {
    const parsed = JSON.parse(record) as unknown
    if (!isObject(parsed)) return []
    entry = parsed
  } catch (err) {
    // An entry that is not JSON holds nothing to show; anything else is not this reader's to hide.
    if (err instanceof SyntaxError) return []
    throw err
  }
  const kind = entry.kind
  const message = Array.isArray(entry.model) && isObject(entry.model[0]) ? entry.model[0] : null
  const at = message && typeof message.timestamp === 'number' ? message.timestamp : 0
  if (kind === 'pi.compaction') {
    return [
      {
        kind: 'note',
        at,
        about: 'shortened',
        text: 'What came before this was summarised, to make room in its conversation.',
      },
    ]
  }
  if (!message) return []
  const items: WorkItem[] = []
  if (message.role === 'user') {
    const text = withoutSkill(textOf(message.content))
    if (text) items.push({ kind: 'sent', at, text, images: [] })
  } else if (message.role === 'assistant') {
    const named = typeof entry.byTaskId === 'number' ? `g${entry.byTaskId}` : `e${entry.id}`
    const content = Array.isArray(message.content) ? message.content : []
    const thought = content
      .filter((part) => isObject(part) && part.type === 'thinking')
      .map((part) => String((part as { thinking?: unknown }).thinking ?? ''))
      .join('')
    if (thought.trim())
      items.push({ kind: 'thought', at, message: named, text: thought, part: null })
    const text = textOf(content)
    if (text.trim()) items.push({ kind: 'reply', at, message: named, text, part: null })
    for (const part of content) {
      if (!isObject(part) || part.type !== 'toolCall' || typeof part.name !== 'string') continue
      const call = typeof part.id === 'string' ? part.id : `${entry.id}-${items.length}`
      items.push({ kind: 'call', at, call, tool: part.name, input: part.arguments ?? {} })
      // A question waits for its answer (`ask.ts`): drawn with the answers it offered.
      const asked = askedOf(part.name, part.arguments)
      if (asked) items.push({ kind: 'question', at, call, asks: [asked], plan: null })
    }
    const stop = message.stopReason
    const calls = items.some((one) => one.kind === 'call')
    if (stop === 'error') {
      const why = typeof message.errorMessage === 'string' ? message.errorMessage : null
      items.push({ kind: 'turn', at, state: 'failed', text: why })
    } else if (stop === 'aborted') items.push({ kind: 'turn', at, state: 'stopped', text: null })
    else if (!calls) items.push({ kind: 'turn', at, state: 'done', text: null })
  } else if (message.role === 'toolResult') {
    const call = typeof message.toolCallId === 'string' ? message.toolCallId : `${entry.id}`
    const ok = message.isError === true ? false : message.isError === false ? true : null
    const text = resultSaid(message)
    items.push({ kind: 'result', at, call, ok, text })
    // What a question came to: its answer, or why it was not asked.
    if (message.toolName === ASK) items.push({ kind: 'answered', at, call, ok, answers: [], text })
  }
  return items.slice(0, THROUGH)
}

/** What is being written now, from `pi.live`: null when nothing is. */
export function liveOf(store: { doc(kind: string): Record<string, unknown> | null }): Live | null {
  const live = store.doc('pi.live')
  const run = live && isObject(live.run) ? live.run : null
  if (!run || typeof run.taskId !== 'number') return null
  const generation = isObject(live?.generation) ? live.generation : null
  const message = generation && isObject(generation.message) ? generation.message : null
  const content = message && Array.isArray(message.content) ? message.content : []
  const thought = content
    .filter((part) => isObject(part) && part.type === 'thinking')
    .map((part) => String((part as { thinking?: unknown }).thinking ?? ''))
    .join('')
  const calls = content.filter((part) => isObject(part) && part.type === 'toolCall').length
  return { task: run.taskId, thought, reply: textOf(content), calls }
}

/** The words being written as events, numbered inside their generation's span by how far they got. */
export function liveEvents(live: Live | null, now: number): WorkEvent[] {
  if (!live) return []
  const base = live.task * PER
  const message = `g${live.task}`
  // Whole as far as it has got, each time: it takes the place of what was shown of it, and the
  // answer, once stored, takes the place of it by the same name.
  const part = null
  const out: WorkEvent[] = []
  const step = (text: string, more = 0) => Math.min(SPAN - 1, Math.floor(text.length / STEP) + more)
  if (live.thought.trim()) {
    const n = base + THOUGHT_AT + step(live.thought)
    out.push({ n, kind: 'thought', at: now, message, text: live.thought, part })
  }
  if (live.reply.trim()) {
    // One on for each call begun: the end of a sentence it went on from is handed over then, not
    // held until the answer is stored, which waits for every argument of every call.
    const n = base + REPLY_AT + step(live.reply, live.calls)
    out.push({ n, kind: 'reply', at: now, message, text: live.reply, part })
  }
  return out
}

/** A question `tade_ask` put, with the answers it offered, or null for any other call. */
export function askedOf(tool: string, input: unknown): WorkAsked | null {
  if (tool !== ASK || !isObject(input) || typeof input.question !== 'string') return null
  const options = Array.isArray(input.options) ? input.options : []
  return {
    ask: input.question,
    short: null,
    many: false,
    options: options
      .filter((one): one is string => typeof one === 'string')
      .map((label) => ({ label, about: null })),
  }
}

function eventsOf(row: Row): WorkEvent[] {
  return entryItems(row.record).map((item, index) => ({ ...item, n: row.id * PER + index }))
}

const through = (id: number) => id * PER + THROUGH
/** The number an entry's first event has, whether or not it holds one. */
const startOf = (row: Row | undefined) => (row ? row.id * PER : 0)

/**
 * A page of a durable agent's work out of its store, as `WorkerAdapter.work` answers. A store that
 * is not there is nothing yet; one Pi Durable wrote in another shape is said, never read wrong.
 */
export function workInStore(path: string, ask: WorkAsk, now = Date.now()): WorkPage {
  return withStore(
    path,
    () => gone(ask),
    (store) => pageOf(store, ask, now),
  )
}

/** How many entries one search reads at most: a store is a few thousand, a long one tens. */
const SEARCHED = 20_000

/**
 * The events of a store that have every word asked for in what was said or done, newest first
 * (`foundBy`): never what a command printed. SQLite picks out the entries holding the words and
 * leaves the results out, so a store's megabytes of output are never parsed; only the few rows it
 * hands back are read, and each is held to the same rule `work` numbers it by.
 */
export function findInStore(path: string, ask: WorkFind): WorkEvent[] {
  const words = ask.words.map((one) => one.trim().toLowerCase()).filter((one) => one !== '')
  if (words.length === 0 || ask.limit <= 0) return []
  return withStore(
    path,
    () => [],
    (store) => {
      const before =
        ask.before === null || ask.before === undefined
          ? Number.MAX_SAFE_INTEGER
          : Math.floor(ask.before / PER) + 1
      const has = words.map(() => 'instr(lower(record), ?) > 0').join(' AND ')
      const rows = store.db
        .prepare(
          // The words first, which is cheap, and only then the kind, which parses the row: what
          // a call answered is left out unless it is the answer to a question (`answered`).
          `SELECT id, record FROM entries WHERE conversation_id = ? AND id < ? AND ${has}
           AND (json_extract(record, '$.kind') <> 'pi.tool-result'
             OR json_extract(record, '$.model[0].toolName') = ?)
           ORDER BY id DESC LIMIT ?`,
        )
        .all(ROOT, before, ...words, ASK, SEARCHED) as unknown as Row[]
      const found: WorkEvent[] = []
      for (const row of rows) {
        const events = eventsOf(row).filter(
          (one) =>
            (ask.before === null || ask.before === undefined || one.n < ask.before) &&
            foundBy(one, words),
        )
        for (const one of events.reverse()) {
          found.push(one)
          if (found.length >= ask.limit) return found
        }
      }
      return found
    },
  )
}

/**
 * Open a store read-only for one read, and close it again. `none` where there is no store yet, or
 * one whose first open has not got as far as its schema; a store of another schema, a file that is
 * no database, one that cannot be read are said by throwing, saying which.
 */
export function withStore<T>(path: string, none: () => T, read: (store: Store) => T): T {
  if (!existsSync(path)) return none()
  let store: Store
  try {
    store = new Store(path)
  } catch (err) {
    throw new Error(`could not open ${path}: ${(err as Error).message}`)
  }
  try {
    let version: number | null
    try {
      version = store.version()
    } catch (err) {
      throw new Error(`could not read ${path}: ${(err as Error).message}`)
    }
    if (version === null) return none()
    if (version !== SCHEMA) {
      throw new Error(`its store is Pi Durable's schema ${version}, and Tade reads ${SCHEMA}`)
    }
    return read(store)
  } finally {
    store.close()
  }
}

/**
 * Whether a number is a place in this store: the start, an event of an entry or all of it, or
 * words a generation wrote while it ran. Anything else is another store's, and refused.
 */
function placeIn(store: Store, n: number): boolean {
  if (n === -1) return true
  if (!Number.isSafeInteger(n) || n < 0) return false
  const id = Math.floor(n / PER)
  const index = n - id * PER
  const own = store.one(id)
  if (own) return index === 0 || index === THROUGH || index < entryItems(own.record).length
  return store.generation(id)
}

function gone(ask: WorkAsk): WorkPage {
  return { ...NO_WORK, reset: (ask.record ?? '') !== '' }
}

function pageOf(store: Store, ask: WorkAsk, now: number): WorkPage {
  const record = store.record()
  if (record === '') return gone(ask)
  const live = liveEvents(liveOf(store), now)
  const limit = Math.max(1, ask.limit)
  const newest = (): WorkPage => newestOf(store, record, limit, live)
  const asked = ask.record ?? ''
  const after = ask.after ?? null
  const before = ask.before ?? null
  const other = (): WorkPage => ({ ...NO_WORK, record, reset: true, next: newest().next })
  if (asked !== '' && asked !== record) return other()
  const isPlace = (n: number) => placeIn(store, n)
  if (after !== null) {
    if (!isPlace(after)) return other()
    return afterOf(store, record, after, limit, live)
  }
  if (before !== null) {
    if (!isPlace(before)) return other()
    return beforeOf(store, record, before, limit, live)
  }
  return newest()
}

/** Events in order, with the words being written that fall inside `[from, to]`. */
function withLive(events: WorkEvent[], live: WorkEvent[], from: number, to: number): WorkEvent[] {
  const inside = live.filter((one) => one.n >= from && one.n <= to)
  if (inside.length === 0) return events
  return [...events, ...inside].sort((a, b) => a.n - b.n)
}

function newestOf(store: Store, record: string, limit: number, live: WorkEvent[]): WorkPage {
  const rows = store.before(Number.MAX_SAFE_INTEGER, Math.min(limit, ROWS)).reverse()
  const older = rows.length > 0 && store.before(rows[0]?.id ?? 0, 1).length > 0
  const events = rows.flatMap(eventsOf)
  const last = rows.at(-1)
  const from = older ? startOf(rows[0]) : -1
  const all = withLive(events, live, from, Number.MAX_SAFE_INTEGER)
  const stored = last ? through(last.id) : -1
  const next = Math.max(stored, ...live.map((one) => one.n))
  return {
    record,
    reset: false,
    events: all,
    earlier: older ? startOf(rows[0]) : null,
    next,
    more: false,
  }
}

function afterOf(
  store: Store,
  record: string,
  after: number,
  limit: number,
  live: WorkEvent[],
): WorkPage {
  const id = Math.floor(after / PER)
  const index = after - id * PER
  const own = index < THROUGH && after >= 0 ? store.one(id) : undefined
  const events = own ? eventsOf(own).filter((one) => one.n > after) : []
  const rows = store.after(after < 0 ? -1 : id, Math.min(limit, ROWS) + 1)
  const more = rows.length > Math.min(limit, ROWS)
  const read = more ? rows.slice(0, -1) : rows
  for (const row of read) events.push(...eventsOf(row))
  const last = read.at(-1)
  let next = last ? through(last.id) : after
  if (!more) next = Math.max(next, ...live.filter((one) => one.n > after).map((one) => one.n))
  return {
    record,
    reset: false,
    events: withLive(events, live, after + 1, next),
    earlier: null,
    next,
    more,
  }
}

function beforeOf(
  store: Store,
  record: string,
  before: number,
  limit: number,
  live: WorkEvent[],
): WorkPage {
  const id = Math.floor(before / PER)
  const own = store.one(id)
  const mine = own ? eventsOf(own).filter((one) => one.n < before) : []
  const rows = store.before(id, Math.min(limit, ROWS) + 1)
  const older = rows.length > Math.min(limit, ROWS)
  const read = (older ? rows.slice(0, -1) : rows).reverse()
  const events = [...read.flatMap(eventsOf), ...mine]
  const from = older ? startOf(read[0]) : -1
  const all = withLive(events, live, from, before - 1)
  return {
    record,
    reset: false,
    events: all,
    // Where the next page back ends: the first entry read, which may hold no event of its own.
    earlier: older ? startOf(read[0]) : null,
    next: before - 1,
    more: true,
  }
}
