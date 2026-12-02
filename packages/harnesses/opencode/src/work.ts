import { createHash } from 'node:crypto'
import {
  listOf,
  NO_WORK,
  objectOf,
  PER_LINE,
  textOf,
  type WorkAsk,
  type WorkEvent,
  type WorkItem,
  type WorkPage,
  workMoment,
} from '@tade/harnesses-core'
import { answerOfPart, type Exported, toolName } from './record.ts'

// An agent's own words and work, out of the document OpenCode exports of a
// session (`record.ts`): there is no file to read by position, so a number is
// which message it is in and which thing of that message.
//
// **Only what is settled is numbered.** A message grows while it is being
// said, and a call is answered after the next one was made: an event numbered
// before one that comes to stand in front of it would be lost to whoever had
// already passed that number. So the events end at the first thing that may
// still change, and go on from there once it cannot.

type Json = Record<string, unknown>

/** How many events one message may hold. */
const MOST = PER_LINE - 1

/** A page of an exported session's events. A document holds the whole session, so nothing is read twice. */
export function workOf(exported: Exported | null, ask: WorkAsk): WorkPage {
  const asked = ask.record ?? ''
  if (exported === null || exported.messages.length === 0) {
    return { ...NO_WORK, reset: asked !== '' }
  }
  const record = recordOf(exported)
  const events = eventsOf(exported)
  const next = events.at(-1)?.n ?? -1
  const after = ask.after ?? null
  const before = ask.before ?? null
  const n = after ?? before
  const bad = n !== null && (!Number.isSafeInteger(n) || n < -1 || n > next + 1)
  if ((asked !== '' && asked !== record) || bad) {
    return { ...NO_WORK, record, reset: true, next }
  }
  const limit = Math.max(1, ask.limit)
  if (after !== null) {
    const later = events.filter((one) => one.n > after)
    const page = later.slice(0, limit)
    return {
      record,
      reset: false,
      events: page,
      earlier: page[0]?.n ?? null,
      next: page.at(-1)?.n ?? after,
      more: later.length > page.length,
    }
  }
  const all = before === null ? events : events.filter((one) => one.n < before)
  const page = all.slice(-limit)
  return {
    record,
    reset: false,
    events: page,
    earlier: all.length > page.length ? (page[0]?.n ?? null) : null,
    next: before === null ? next : before - 1,
    more: before !== null,
  }
}

/** Which session this is: its id, and the first thing in it, so one put in its place is another. */
function recordOf(exported: Exported): string {
  return createHash('sha256')
    .update(`${exported.info.id}\n${exported.messages[0]?.id}`)
    .digest('base64url')
    .slice(0, 16)
}

/** Every settled event, oldest first. */
function eventsOf(exported: Exported): WorkEvent[] {
  const events: WorkEvent[] = []
  for (const [at, message] of exported.messages.entries()) {
    // Once another message came after, a reply is as finished as it will be.
    const over = at < exported.messages.length - 1 && exported.messages[at + 1]?.type !== 'user'
    const { items, settled } = itemsOf(message, over)
    for (const [index, item] of items.slice(0, MOST).entries()) {
      events.push({ ...item, n: at * PER_LINE + index })
    }
    if (!settled) break
  }
  return events
}

function itemsOf(message: Json, over: boolean): { items: WorkItem[]; settled: boolean } {
  const time = objectOf(message.time)
  const at = workMoment(time?.created)
  switch (message.type) {
    case 'user':
      return {
        items: [
          {
            kind: 'sent',
            at,
            text: textOf(message.text) ?? '',
            images: listOf(message.files).flatMap(pictureOf),
          },
        ],
        settled: true,
      }
    case 'assistant':
      return replyOf(message, at, over || time?.completed !== undefined)
    case 'idle': {
      const state =
        message.outcome === 'interrupted'
          ? 'stopped'
          : message.outcome === 'failed'
            ? 'failed'
            : 'done'
      return { items: [{ kind: 'turn', at, state, text: null }], settled: true }
    }
    case 'compaction':
      if (message.status === 'completed') {
        return { items: [{ kind: 'note', at, about: 'shortened', text: '' }], settled: true }
      }
      return { items: [], settled: over || message.status === 'failed' }
    default:
      return { items: [], settled: true }
  }
}

function pictureOf(value: unknown): string[] {
  const one = objectOf(value)
  if (one === null) return []
  const name = textOf(one.path) ?? textOf(one.filename) ?? textOf(one.name)
  if (name !== null && name !== '') return [name]
  return textOf(one.mime)?.startsWith('image/') === true ? ['picture'] : []
}

/** One step: its thinking, its words and its calls, up to the first that may still change. */
function replyOf(
  message: Json,
  at: number,
  done: boolean,
): { items: WorkItem[]; settled: boolean } {
  const items: WorkItem[] = []
  const id = textOf(message.id)
  const parts = listOf(message.content)
  for (const [index, piece] of parts.entries()) {
    const part = objectOf(piece)
    if (part === null) continue
    // Words are still being written only where nothing came after them.
    const settled = done || index < parts.length - 1
    if (part.type === 'text' || part.type === 'reasoning') {
      if (!settled) return { items, settled: false }
      const text = textOf(part.text) ?? ''
      if (text.trim() === '') continue
      const kind = part.type === 'text' ? 'reply' : 'thought'
      const own = id === null ? null : `${id}/${index}`
      items.push({ kind, at, message: own, text, part: null })
    } else if (part.type === 'tool') {
      const call = textOf(part.id) ?? ''
      const began = workMoment(objectOf(part.time)?.created) || at
      const state = objectOf(part.state)
      // What it is called with is still being written until it is run.
      if (!done && state?.status === 'pending') return { items, settled: false }
      items.push({
        kind: 'call',
        at: began,
        call,
        tool: toolName(textOf(part.name) ?? 'tool'),
        input: state?.input ?? {},
      })
      const answer = answerOfPart(part)
      if (answer === null) {
        if (!done) return { items, settled: false }
        continue
      }
      const ended = workMoment(objectOf(part.time)?.completed) || began
      items.push({ kind: 'result', at: ended, call, ok: answer.ok, text: answer.result })
    }
  }
  if (!done) return { items, settled: false }
  const error = objectOf(message.error)
  if (error !== null && error.type !== 'aborted') {
    const text = textOf(error.message) ?? textOf(error.type) ?? ''
    items.push({ kind: 'note', at, about: 'trouble', text })
  }
  return { items, settled: true }
}
