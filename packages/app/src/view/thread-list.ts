import {
  type ChannelOwner,
  countsUnread,
  printable,
  type Thread,
  type ThreadLine,
} from '@tade/core/pure'
import type { ThreadModelShown, ThreadsFacts } from '../frame.ts'
import type { ThreadSort } from '../model.ts'

// What the Threads place says about a thread, worked out once for every drawing
// of it (design §4.1, §10 and the addendum Amir approved on 29 Dec, "Go for it"):
// how a channel's threads are ordered, which ones you were last in, how long
// ago something happened in the words a person reads, and the row of facts
// under a title — its agent, its model, how many messages, its automations and
// what asks you. Never "chat", "conversation" or "topic" as a kind word.
//
// Pure, like every region: no `node:` import, no clock read (`now` is handed in).

/** How a sort is said in a channel's heading: one short word. */
export const SORT_WORDS: Readonly<Record<ThreadSort, string>> = {
  sent: 'as sent',
  recent: 'by latest reply',
  unread: 'unread',
  created: 'newest',
  name: 'a–z',
}

/** A channel's threads in the order it is sorted by; the fold's order (newest activity) breaks ties. */
export function sortThreads(threads: readonly Thread[], sort: ThreadSort): Thread[] {
  const order = new Map(threads.map((one, i) => [one.key, i]))
  const tie = (a: Thread, b: Thread) =>
    b.last - a.last || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0)
  const loud = (one: Thread) => (one.unread > 0 && !one.muted ? 1 : 0)
  const all = [...threads]
  switch (sort) {
    // Its messages, oldest first, as its stream draws them; one with nothing said yet has none.
    case 'sent':
      return all
        .filter((one) => one.root !== null)
        .sort(
          (a, b) =>
            (a.root?.at ?? 0) - (b.root?.at ?? 0) || (a.root?.seq ?? 0) - (b.root?.seq ?? 0),
        )
    case 'unread':
      return all.sort((a, b) => loud(b) - loud(a) || tie(a, b))
    case 'created':
      return all.sort((a, b) => b.first - a.first || tie(a, b))
    case 'name':
      return all.sort(
        (a, b) =>
          printable(a.title).localeCompare(printable(b.title), undefined, {
            sensitivity: 'base',
          }) || tie(a, b),
      )
    default:
      return all.sort(tie)
  }
}

/** A channel's archived threads, newest first: the fold keeps them, the area leaves them out. */
export function archivedIn(facts: Pick<ThreadsFacts, 'fold'>, channel: string): Thread[] {
  return facts.fold.threads.filter((one) => one.archived && one.channels.includes(channel as never))
}

/**
 * When something happened, as a list says it (design §4.1): `now`, `9m`, the
 * time today, `Yesterday`, the weekday within a week, then the date — never a
 * bare `3d`, which reads as a duration. `date` says a moment as `Sun 13 Sep
 * 14:00` (the frame's, so a golden is the same in every time zone).
 */
export function ageOf(at: number, now: number, date: (at: number) => string): string {
  if (at <= 0 || now <= 0) return ''
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const [day, dayOfMonth, month, time] = date(at).split(' ')
  const today = date(now).split(' ')
  const yesterday = date(now - 24 * 60 * 60_000).split(' ')
  const same = (other: string[]) => other[1] === dayOfMonth && other[2] === month
  if (same(today)) return time ?? ''
  if (same(yesterday)) return 'Yesterday'
  if (now - at < 6 * 24 * 60 * 60_000) return day ?? ''
  return `${dayOfMonth} ${month}`
}

/** Who a line is by, as a row says who spoke last: `You`, `Tade` or the company whose orchestrator it was, the agent. */
export function whoSaid(
  line: Pick<ThreadLine, 'by' | 'task' | 'owner' | 'from'>,
  thread: Pick<Thread, 'task'>,
  owners: readonly ChannelOwner[] = [],
): string {
  const theirs = line.owner ? owners.find((one) => one.id === line.owner) : undefined
  if (theirs) return printable(theirs.name)
  if (line.by === 'you' || line.by === 'device') return 'You'
  if (line.by === 'orchestrator' || line.by === 'tade') return 'Tade'
  if (line.by === 'watch') return 'watch'
  // A thread's own agent has no name but its id.
  if (line.from?.startsWith('here/')) return 'agent'
  const task = line.from ?? line.task ?? thread.task
  return task ? (task.split('/').at(-1) ?? 'agent') : 'agent'
}

/**
 * Who spoke last and the first line of what they said (`You: why is…`), from
 * the newest message — never a notice, a tool's output or a card. A reply whose
 * words are only in its thread's file says `…` rather than nothing.
 */
export function lastWords(thread: Thread, owners: readonly ChannelOwner[] = []): string {
  const line = newestSaid(thread)
  if (line === null) return ''
  const says = printable(line.says.split('\n')[0] ?? '').trim() || '…'
  return `${whoSaid(line, thread, owners)}: ${says}`
}

/** The newest message in a thread: never a notice, a tool's output or a card. */
export const newestSaid = (thread: Pick<Thread, 'lines'>): ThreadLine | null =>
  thread.lines.findLast((line) => line.kind === 'said') ?? null

/** How a thread's own agent stands, as its row and head say it. */
export type ThreadAgentWord = 'working' | 'idle' | 'stopped' | 'asks you' | null

/** How its agent stands: asking you outranks working; a topic with none running is `stopped`, one that never had one says nothing. */
export function agentWordOf(
  thread: Pick<Thread, 'key' | 'waiting'>,
  agents: ThreadsFacts['agents'],
): ThreadAgentWord {
  if (thread.waiting > 0) return 'asks you'
  const now = agents?.get(thread.key)
  if (now !== undefined) return now
  return null
}

/**
 * The facts under a thread's title (design §4.1): its agent, its model, how
 * many messages, the automations posting into it and what asks you — `◆ idle
 * · Opus 5.5 · 14 msgs · ⏱ 2 · ? 1`. Each part only where it says something.
 */
export function factsOf(
  thread: Thread,
  agent: ThreadAgentWord,
  model: ThreadModelShown | undefined,
): { glyph: string; agent: string; rest: string } {
  const rest: string[] = []
  if (model) rest.push(model.label)
  if (thread.messages !== null && thread.messages > 0)
    rest.push(`${thread.messages} msg${thread.messages === 1 ? '' : 's'}`)
  if (thread.automations > 0) rest.push(`⏱ ${thread.automations}`)
  if (thread.waiting > 0 && agent !== 'asks you') rest.push(`? ${thread.waiting}`)
  if (thread.muted) rest.push('muted')
  if (thread.autoArchived) rest.push('archived for going quiet')
  else if (thread.archived) rest.push('archived')
  const glyph = agent === null ? '' : agent === 'stopped' ? '◇' : agent === 'asks you' ? '?' : '◆'
  return { glyph, agent: agent ?? '', rest: rest.join(' · ') }
}

/**
 * The time the `NEW` rule goes above in a thread just opened: its first
 * line the person had not seen that counts as unread (an agent's or Tade's
 * words), or null where there is none. Read when the thread is opened, before
 * opening it settles what is unread.
 */
export const firstUnreadAt = (thread: Pick<Thread, 'fresh'>): number | null =>
  thread.fresh[0]?.at ?? null
