import type { PlanLimits } from '@tade/harnesses-core'
import {
  type HarnessSpend,
  type HistoryAsk,
  type HistoryItem,
  type HistoryPage,
  headOf,
  NO_HISTORY,
  noHarnessSpend,
  type ToolAnswer,
  withoutPictures,
  withoutSkill,
} from '@tade/harnesses-core'
import { limitsOf } from './limits.ts'
import type { RecordLine } from './said.ts'
import { resultSaid, sessionUsageOf, summaryOf, textOf, writesOf } from './signals.ts'
import { type Row, type Store, withStore } from './store-read.ts'

// What else Tade reads of a durable agent's conversation, out of its Pi Durable store: a page of
// it for the window (`history`), the whole answer to one call (`callAnswer`), what it spent
// (`spent`), whether there is one (`hasConversation`), the last plan reading its answers carried
// (`limits`), and what a lane opened again replays. Every one of them read where the conversation
// is, so nothing keeps a copy of it beside the store.
//
// Each opens the store read-only for one read and closes it (`withStore`), beside the host that
// writes it. Pure folds over the rows are exported, so they are tested without a store.

/** How many entries a page of history reads at most, whatever it was asked for. */
const MOST = 2_000

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The one message an entry holds, its kind, and when it was said; null for anything else. */
function messageOf(record: string): {
  kind: string
  message: Record<string, unknown>
  at: number
} | null {
  let entry: unknown
  try {
    entry = JSON.parse(record)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (!isObject(entry) || !Array.isArray(entry.model) || !isObject(entry.model[0])) return null
  const message = entry.model[0]
  const at = typeof message.timestamp === 'number' ? message.timestamp : 0
  return { kind: String(entry.kind ?? ''), message, at }
}

/** What one entry says of the conversation, as a page of history holds it. */
export function historyItems(record: string): {
  items: HistoryItem[]
  results: { id: string; ok: boolean | null; result: string }[]
  opens: boolean
} {
  const none = { items: [], results: [], opens: false }
  const one = messageOf(record)
  if (!one) return none
  const { message, at } = one
  if (message.role === 'user') {
    // The pictures said with it are lines `promptWithImages` put under its words: named again here, so the
    // person's line names them (`Message.files`) and a device draws their thumbnails, as when it was said.
    const { text, images } = withoutPictures(withoutSkill(textOf(message.content)))
    return text ? { items: [{ kind: 'sent', text, images, at }], results: [], opens: true } : none
  }
  if (message.role === 'assistant') {
    const content = Array.isArray(message.content) ? message.content : []
    const items: HistoryItem[] = []
    const text = textOf(content)
    if (text.trim()) items.push({ kind: 'reply', text, at })
    for (const part of content) {
      if (!isObject(part) || part.type !== 'toolCall' || typeof part.name !== 'string') continue
      if (typeof part.id !== 'string') continue
      items.push({
        kind: 'tool',
        id: part.id,
        tool: part.name,
        input: part.arguments ?? {},
        ok: null,
        result: null,
        at,
      })
    }
    return { items, results: [], opens: false }
  }
  if (message.role === 'toolResult' && typeof message.toolCallId === 'string') {
    const ok = message.isError === true ? false : message.isError === false ? true : null
    return {
      items: [],
      results: [{ id: message.toolCallId, ok, result: resultSaid(message) }],
      opens: false,
    }
  }
  return none
}

/**
 * A page of history out of rows newest first: at least `limit` items, starting on something sent
 * where it can, so a call and its answer are on the same page; each answer cut to its head
 * (`headOf`), its whole read again by `callAnswer`. `earlier` is the id the page starts at.
 */
export function historyPageOf(rows: readonly Row[], limit: number, more: boolean): HistoryPage {
  const taken: { id: number; line: ReturnType<typeof historyItems> }[] = []
  let count = 0
  let start: number | null = null
  for (const row of rows) {
    const line = historyItems(row.record)
    taken.push({ id: row.id, line })
    count += line.items.length
    if (count >= limit && line.opens) {
      start = row.id
      break
    }
  }
  if (start === null && more && taken.length > 0) start = taken.at(-1)?.id ?? null
  taken.reverse()
  const answers = new Map<string, { ok: boolean | null; result: string; cut?: true }>()
  for (const { line } of taken) {
    for (const one of line.results) answers.set(one.id, { ok: one.ok, ...headOf(one.result) })
  }
  const items = taken.flatMap(({ line }) =>
    line.items.map((item): HistoryItem => {
      if (item.kind !== 'tool') return item
      const answer = answers.get(item.id)
      if (!answer) return item
      return { ...item, ...answer }
    }),
  )
  return { items, earlier: start === null ? null : String(start) }
}

/** A page of a durable agent's conversation, newest first back from `before`. */
export function historyInStore(path: string, ask: HistoryAsk): HistoryPage {
  return withStore(
    path,
    () => NO_HISTORY,
    (store) => {
      const before = ask.before === undefined || ask.before === null ? null : Number(ask.before)
      if (before !== null && (!Number.isSafeInteger(before) || before < 0)) return NO_HISTORY
      // Enough to start the page on something sent, within a bound: a turn of many calls is long.
      const wanted = Math.min(MOST, Math.max(ask.limit, 1) * 4)
      const rows = store.before(before ?? Number.MAX_SAFE_INTEGER, wanted + 1)
      const more = rows.length > wanted
      return historyPageOf(more ? rows.slice(0, -1) : rows, Math.max(ask.limit, 1), more)
    },
  )
}

/** One call's whole answer, as the store keeps it, or null where none was stored. */
export function answerInStore(path: string, call: string): ToolAnswer | null {
  return withStore(
    path,
    () => null,
    (store) => {
      const row = store.db
        .prepare(
          `SELECT record FROM entries WHERE conversation_id = 1
           AND json_extract(record, '$.model[0].toolCallId') = ? ORDER BY id DESC LIMIT 1`,
        )
        .get(call) as { record: string } | undefined
      if (!row) return null
      const one = historyItems(row.record).results[0]
      return one ? { ok: one.ok, result: one.result } : null
    },
  )
}

/** Whether the store holds a conversation: anything said in it. */
export function conversationInStore(path: string): boolean {
  return withStore(
    path,
    () => false,
    (store) => store.before(Number.MAX_SAFE_INTEGER, 1).length > 0,
  )
}

/** How many entries are looked through for the first thing sent: an opening call or two fit. */
const FIRST_WITHIN = 50

/** How much of the first thing sent a list keeps: a row's worth, the rest is in the conversation. */
const FIRST = 200

/** Words as one line of a list: the first line that says anything, cut to a row's worth. */
function oneLine(text: string): string {
  const said = text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  if (!said) return ''
  return said.length > FIRST ? `${said.slice(0, FIRST - 1)}…` : said
}

/**
 * A store's conversation as "Bring a chat back…" lists one: when it was last written to and the
 * first thing sent in it, on one line. Null for a store with nothing said in it, or none at all.
 */
export function sessionInStore(path: string): { at: number; first: string } | null {
  return withStore(
    path,
    () => null,
    (store) => {
      const newest = store.before(Number.MAX_SAFE_INTEGER, 1)[0]
      if (!newest) return null
      let first = ''
      for (const row of store.after(-1, FIRST_WITHIN)) {
        const sent = historyItems(row.record).items.find((item) => item.kind === 'sent')
        if (sent?.kind === 'sent') {
          first = oneLine(sent.text)
          break
        }
      }
      return { at: messageOf(newest.record)?.at ?? 0, first }
    },
  )
}

/**
 * What the conversation spent, out of `pi.usage` (one total per `provider/model`): tokens of
 * every model, and dollars only of those not on a plan — a plan's turn is priced at list by pi-ai,
 * which is not money anybody paid. `messages` counts the answers that were priced.
 */
export function spentOf(
  usage: Record<string, unknown> | null,
  answers: number,
  model: string | null,
): HarnessSpend {
  const out = noHarnessSpend()
  const session = sessionUsageOf({ 'pi.usage': usage })
  if (session !== null) Object.assign(out, session)
  return { ...out, messages: out.tokens > 0 ? answers : 0, model }
}

/** The model its newest answer ran on, as `provider/model`. */
function lastModel(store: Store): string | null {
  const row = store.db
    .prepare(
      `SELECT json_extract(record, '$.model[0].provider') AS provider,
              json_extract(record, '$.model[0].model') AS model
       FROM entries WHERE conversation_id = 1
       AND json_extract(record, '$.kind') = 'pi.assistant' ORDER BY id DESC LIMIT 1`,
    )
    .get() as { provider: string | null; model: string | null } | undefined
  if (!row?.model) return null
  return row.provider ? `${row.provider}/${row.model}` : row.model
}

/** What a durable agent's conversation spent, as its store keeps it. */
export function spentInStore(path: string): HarnessSpend {
  return withStore(path, noHarnessSpend, (store) => {
    const answers = store.db
      .prepare(
        `SELECT count(*) AS n FROM entries WHERE conversation_id = 1
         AND json_extract(record, '$.kind') = 'pi.assistant'`,
      )
      .get() as { n: number }
    return spentOf(store.doc('pi.usage'), answers.n, lastModel(store))
  })
}

/**
 * The newest plan reading an answer in the store carried: a Claude Code plan says its windows on
 * every answer, so the store keeps every reading it was ever told, and the newest is there after
 * any restart, in any quiet hour. Null where no answer carried one.
 */
export function limitsInStore(path: string): PlanLimits | null {
  return withStore(
    path,
    () => null,
    (store) => {
      const rows = store.db
        .prepare(
          `SELECT record FROM entries WHERE conversation_id = 1
           AND json_extract(record, '$.kind') = 'pi.assistant'
           AND record LIKE '%claude-code.rate-limit%' ORDER BY id DESC LIMIT 1`,
        )
        .all() as { record: string }[]
      for (const row of rows) {
        const one = messageOf(row.record)
        if (one) return limitsOf(one.message, one.at)
      }
      return null
    },
  )
}

/**
 * What a lane opened again replays, out of the store, oldest first: the lines the lane's
 * drawing draws the past from (`replayed`), so a lane reads as it did without a copy kept for it.
 */
export function replayLinesOf(rows: readonly Row[]): RecordLine[] {
  const out: RecordLine[] = []
  for (const row of rows) {
    const one = messageOf(row.record)
    if (!one) continue
    const { message, at } = one
    if (message.role === 'user') {
      const text = withoutSkill(textOf(message.content))
      if (text) out.push({ type: 'sent', at, text })
    } else if (message.role === 'assistant') {
      const content = Array.isArray(message.content) ? message.content : []
      for (const part of content) {
        if (!isObject(part)) continue
        if (part.type === 'thinking' && typeof part.thinking === 'string' && part.thinking.trim()) {
          out.push({ type: 'thought', at, text: part.thinking })
        } else if (part.type === 'toolCall' && typeof part.name === 'string') {
          const id = typeof part.id === 'string' ? part.id : `${row.id}`
          const input = part.arguments ?? {}
          out.push({
            type: 'tool',
            at,
            id,
            tool: part.name,
            title: summaryOf(part.name, input),
            input,
          })
        }
      }
      const text = textOf(content)
      if (text.trim()) out.push({ type: 'reply', at, text })
      const calls = content.some((part) => isObject(part) && part.type === 'toolCall')
      const stop = message.stopReason
      if (stop === 'error') {
        const reason = typeof message.errorMessage === 'string' ? message.errorMessage : undefined
        out.push({ type: 'turn', at, stop: 'refusal', ...(reason ? { reason } : {}) })
      } else if (stop === 'aborted') out.push({ type: 'turn', at, stop: 'cancelled' })
      else if (!calls) out.push({ type: 'turn', at, stop: 'end_turn' })
    } else if (message.role === 'toolResult' && typeof message.toolCallId === 'string') {
      out.push({
        type: 'tool_result',
        at,
        id: message.toolCallId,
        ok: message.isError !== true,
        result: resultSaid(message),
      })
    }
  }
  return out
}

/**
 * The files a conversation's calls wrote, each with when it last was, oldest first: a call of one
 * of pi's own tools that names its file (`writesOf`) whose answer came back without an error — a
 * write that failed wrote nothing. What `Doings` keeps live, read back after a restart.
 */
export function wroteOf(rows: readonly Row[]): { path: string; at: number }[] {
  const calls = new Map<string, string[]>()
  const files = new Map<string, number>()
  for (const row of rows) {
    const one = messageOf(row.record)
    if (!one) continue
    const { message, at } = one
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const part of message.content) {
        if (!isObject(part) || part.type !== 'toolCall' || typeof part.name !== 'string') continue
        const writes = writesOf(part.name, part.arguments)
        if (writes && typeof part.id === 'string') calls.set(part.id, writes)
      }
    } else if (message.role === 'toolResult' && typeof message.toolCallId === 'string') {
      const writes = calls.get(message.toolCallId)
      calls.delete(message.toolCallId)
      if (!writes || message.isError === true) continue
      for (const path of writes) {
        files.delete(path)
        files.set(path, at)
      }
    }
  }
  return [...files].map(([path, at]) => ({ path, at }))
}

/** What a durable agent's conversation wrote, out of its store; nothing where there is none. */
export function wroteInStore(path: string): { path: string; at: number }[] {
  return withStore(
    path,
    () => [],
    (store) =>
      wroteOf(
        store.db
          .prepare(
            // Only the entries that could be a write or its answer are parsed: a store's
            // megabytes of output are never read for this.
            `SELECT id, record FROM entries WHERE conversation_id = 1
             AND (instr(record, '"toolCall"') > 0 OR instr(record, '"toolResult"') > 0)
             AND (instr(record, '"write"') > 0 OR instr(record, '"edit"') > 0)
             ORDER BY id ASC`,
          )
          .all() as unknown as Row[],
      ),
  )
}

/** The newest `most` entries' lines, for a lane opened again; none where there is no store yet. */
export function replayInStore(path: string, most: number): RecordLine[] {
  return withStore(
    path,
    () => [],
    (store) => replayLinesOf(store.before(Number.MAX_SAFE_INTEGER, most).reverse()),
  )
}
