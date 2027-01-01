import { DEFAULT_PLACE } from './places.ts'
import type { PlaceView, Thread, ThreadArea, ThreadFold, ThreadLine } from './threads.ts'

// What is new across every channel, and catching up on it: the one list of unread threads, the
// order Catch up goes in, what its card holds, and what each answer writes. Every surface asks
// here, so the number on a row, the list it opens and the cards after it never disagree.
//
// **An answer names the line it goes up to**, the newest that was on the screen: one that arrives
// while somebody reads stays new. Undo of one thread is that thread put back to unread from where
// its card began; of *Mark all as read*, that mark taken back by its id.
//
// Pure: no clock, no I/O.

/** Why a thread is where it is in Catch up: it asks the person, they follow it, or neither. */
export type CatchUpGroup = 'asks' | 'followed' | 'rest'

/** One thread in the list of unread threads, with the channel it is said under. */
export interface ThreadInList {
  thread: Thread
  channel: PlaceView
}

export interface UnreadThreads {
  /** Every unread thread and every followed one: unread first, newest activity at the top. */
  list: readonly ThreadInList[]
  /** Unread threads in the order Catch up goes. */
  catchUp: readonly (ThreadInList & { group: CatchUpGroup })[]
  /** Followed threads with something new: the number on the `Threads` row, never drawn as a 0. */
  followed: number
  /** Threads with something new, followed or not. */
  unread: number
}

/**
 * Every thread worth a row, across the channels. A thread in several channels is one row, under
 * its home where that is drawn; one muted, or only in muted channels, is in neither.
 */
export function unreadThreads(area: Pick<ThreadArea, 'channels'>): UnreadThreads {
  const rows = new Map<string, ThreadInList & { place: number }>()
  const channels = [
    ...area.channels.filter((one) => one.key === DEFAULT_PLACE),
    ...area.channels.filter((one) => one.key !== DEFAULT_PLACE),
  ]
  for (const [place, channel] of channels.entries()) {
    if (channel.muted) continue
    for (const thread of channel.threads) {
      if (thread.muted || (thread.unread === 0 && !thread.followed)) continue
      if (!rows.has(thread.key) || thread.home === channel.key)
        rows.set(thread.key, { thread, channel, place })
    }
  }
  const newest = (a: ThreadInList, b: ThreadInList) =>
    b.thread.last - a.thread.last || (a.thread.key < b.thread.key ? -1 : 1)
  const all = [...rows.values()].sort(
    (a, b) => Number(b.thread.unread > 0) - Number(a.thread.unread > 0) || newest(a, b),
  )
  const unread = all.filter((one) => one.thread.unread > 0)
  const grouped = unread.map((one) => ({ ...one, group: groupOf(one.thread) }))
  const catchUp = grouped.sort((a, b) => {
    const by = GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group)
    return by || (a.group === 'rest' ? a.place - b.place : 0) || newest(a, b)
  })
  return {
    list: all.map(({ thread, channel }) => ({ thread, channel })),
    catchUp: catchUp.map(({ thread, channel, group }) => ({ thread, channel, group })),
    followed: unread.filter((one) => one.thread.followed).length,
    unread: unread.length,
  }
}

const GROUPS: readonly CatchUpGroup[] = ['asks', 'followed', 'rest']

const groupOf = (thread: Thread): CatchUpGroup =>
  thread.waiting > 0 ? 'asks' : thread.followed ? 'followed' : 'rest'

/** The most lines one card holds; the rest stay new, and are the next card of the same thread. */
export const CATCH_UP_LINES_MOST = 60

/** What a card shows of a thread: what is new in it, oldest first. */
export interface CatchUpCard {
  lines: readonly ThreadLine[]
  /** The first new line (`from`) and the last this card shows (`upTo`): what its two answers name. */
  from: number
  upTo: number
  /** New lines after those: never marked read by this card's answer. */
  left: number
}

/**
 * A thread's card, or null where nothing in it is new. **Cut at the newest end**: what did not fit
 * is after `upTo`, so reading the card never reads a line it did not show.
 */
export function catchUpCard(
  thread: Pick<Thread, 'fresh' | 'lines'>,
  most = CATCH_UP_LINES_MOST,
): CatchUpCard | null {
  const first = thread.fresh[0]
  if (first === undefined) return null
  const from = thread.lines.indexOf(first)
  // The person's own words among them are kept: an answer reads oddly without what it answers.
  const said = thread.lines.slice(from).filter((one) => one.kind === 'said' || isFresh(thread, one))
  const lines = said.slice(0, Math.max(1, most))
  const last = lines.at(-1) ?? first
  return {
    lines,
    from: first.seq,
    upTo: last.seq,
    left: thread.fresh.filter((one) => one.seq > last.seq).length,
  }
}

const isFresh = (thread: Pick<Thread, 'fresh'>, line: ThreadLine): boolean =>
  thread.fresh.some((one) => one.seq === line.seq)

/** New messages under a thread's own: what its replies line says as `N new`. Nought is never said. */
export const newReplies = (thread: Pick<Thread, 'fresh' | 'root'>): number =>
  thread.fresh.filter((one) => one.seq !== thread.root?.seq).length

/** What is new in a thread: its first new line and the newest there is, or null where nothing is. */
export function unseenIn(
  thread: Pick<Thread, 'fresh' | 'lines'>,
): { from: number; upTo: number } | null {
  const first = thread.fresh[0]
  if (first === undefined) return null
  return { from: first.seq, upTo: thread.lines.at(-1)?.seq ?? first.seq }
}

/** The newest line of any thread: what *Mark all as read* goes up to. 0 where there is none. */
export function newestLine(fold: Pick<ThreadFold, 'threads'>): number {
  let newest = 0
  for (const thread of fold.threads) newest = Math.max(newest, thread.lines.at(-1)?.seq ?? 0)
  return newest
}

/** What a look at a whole thread writes (`thread_seen`): up to its newest line, and no further. */
export const readTo = (
  thread: Pick<Thread, 'key' | 'last' | 'lines'>,
): { thread: string; upTo: number; line?: number } => {
  const line = thread.lines.at(-1)?.seq
  return { thread: thread.key, upTo: thread.last, ...(line === undefined ? {} : { line }) }
}

/** What may be answered while catching up, from any surface. */
export type CatchUpAct =
  | { act: 'read'; thread: string; upTo: number }
  | { act: 'keep'; thread: string; from: number }
  | { act: 'all'; upTo: number; id: string }
  | { act: 'undo'; id: string }

/** The journal line an answer writes, or why none is: it is so already, or there is no such thread. */
export type CatchUpWrites =
  | { does: 'writes'; type: string; detail: Record<string, unknown>; said: string }
  | { does: 'nothing'; said: string }
  | { does: 'refuses'; why: string }

/**
 * What an answer writes. A mark past the newest line there is goes no further than that line:
 * nothing is ever read before it was said.
 */
export function catchUpWrites(
  act: CatchUpAct,
  fold: Pick<ThreadFold, 'threads' | 'byKey'>,
  seenAll: readonly { id: string; line: number | null }[] = [],
): CatchUpWrites {
  if (act.act === 'undo') {
    const mark = seenAll.find((one) => one.id === act.id)
    if (mark === undefined)
      return { does: 'refuses', why: 'there is no such mark to take back here' }
    if (mark.line === null) return { does: 'nothing', said: CATCH_UP_SAYS.undone }
    return {
      does: 'writes',
      type: 'threads_unseen',
      detail: { id: act.id },
      said: CATCH_UP_SAYS.undone,
    }
  }
  if (act.act === 'all') {
    // Sent twice with one id is the same press.
    if (seenAll.some((one) => one.id === act.id))
      return { does: 'nothing', said: CATCH_UP_SAYS.all }
    const line = Math.min(act.upTo, newestLine(fold))
    if (line <= 0 || !fold.threads.some((one) => (one.fresh[0]?.seq ?? Infinity) <= line))
      return { does: 'nothing', said: CATCH_UP_SAYS.nothing }
    return {
      does: 'writes',
      type: 'threads_seen',
      detail: { id: act.id, line },
      said: CATCH_UP_SAYS.all,
    }
  }
  const thread = fold.byKey.get(act.thread)
  if (thread === undefined) return { does: 'refuses', why: `there is no thread ${act.thread} here` }
  if (act.act === 'read') {
    const upTo = thread.lines.findLast((one) => one.seq <= act.upTo)
    if (upTo === undefined || (thread.fresh[0]?.seq ?? Infinity) > upTo.seq)
      return { does: 'nothing', said: CATCH_UP_SAYS.nothing }
    return {
      does: 'writes',
      type: 'thread_seen',
      detail: { thread: thread.key, upTo: upTo.at, line: upTo.seq },
      said: CATCH_UP_SAYS.read,
    }
  }
  const from = thread.lines.find((one) => one.seq >= act.from)
  // It was only looked at, so it is unread from there as it stands: nothing to write.
  if (from === undefined || (thread.fresh[0]?.seq ?? Infinity) <= act.from)
    return { does: 'nothing', said: CATCH_UP_SAYS.kept }
  return {
    does: 'writes',
    type: 'thread_unseen',
    detail: { thread: thread.key, line: from.seq },
    said: CATCH_UP_SAYS.kept,
  }
}

/** What each answer says once it is done, the same words on every surface. */
export const CATCH_UP_SAYS = {
  read: 'Marked as read',
  kept: 'Kept unread',
  all: 'Marked all as read',
  undone: 'Undone',
  nothing: 'Nothing in it was new',
} as const

const threads = (n: number): string => `${n} thread${n === 1 ? '' : 's'}`

/** What the end of Catch up says: what was read and what was kept, neither ever as a 0. */
export function caughtUpSays(read: number, kept: number): string {
  if (read > 0 && kept > 0) return `${threads(read)} read, ${kept} kept unread`
  if (read > 0) return `${threads(read)} read`
  return kept > 0 ? `${threads(kept)} kept unread` : 'Nothing new'
}
