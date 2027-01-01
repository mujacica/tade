import {
  type CatchUpGroup,
  catchUpCard,
  newestLine,
  newReplies,
  type Thread,
  type ThreadInList,
  unreadThreads,
  unseenIn,
} from '@tade/core/pure'
import {
  type ThreadLineOut,
  type ThreadOut,
  type ThreadsIn,
  threadLineOut,
  threadOut,
} from './threads-out.ts'

// What is new across every channel, and catching up on it, said to a device (`tade/1`'s `catchUp`).
// Every rule — what is new, the order, what a card holds, what its answers name — is `@tade/core`'s
// (`thread-unread.ts`); this cleans, cuts and counts what was cut. Pure.
//
// **A line's number is core's, handed on as it came**: this package reads none (`protocol.test.ts`).

export interface UnderOut {
  key: string
  name: string
}

export interface UnreadThreadsOut {
  threads: { thread: ThreadOut; channel: UnderOut }[]
  left: number
  followed: number
  unread: number
  catchUp: { thread: string; group: CatchUpGroup }[]
  upTo: number
  why: string | null
}

export interface CatchUpOut {
  thread: ThreadOut | null
  channel: UnderOut | null
  lines: ThreadLineOut[]
  from: number | null
  upTo: number | null
  left: number
  why: string | null
}

/** What a thread says is new in it beyond `unread`, and the automation that made it: each absent where there is none. */
export interface NewsOut {
  newReplies?: number
  automation?: { id: string; name?: string; project?: string }
}

/** The protocol's `UNREAD_THREADS_PAGE`, `CATCH_UP_ORDER_MOST` and `CATCH_UP_CARD_LINES`, said again. */
export const UNREAD_ROWS_MOST = 60
export const CATCH_UP_ORDER = 100
export const CARD_LINES_MOST = 60

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

const underOut = (channel: ThreadInList['channel'], clean: ThreadsIn['clean']): UnderOut => ({
  key: channel.key,
  name: cut(clean(channel.name), 120),
})

/** `N new` and the automation's tag, on a row and on a channel's message. */
export function newsOut(
  thread: Pick<Thread, 'fresh' | 'root' | 'automation'>,
  input: Pick<ThreadsIn, 'clean' | 'more'>,
): NewsOut {
  const fresh = newReplies(thread)
  const made = thread.automation
  const known = made === undefined ? null : (input.more?.automationOf?.(made) ?? null)
  return {
    ...(fresh === 0 ? {} : { newReplies: fresh }),
    ...(made === undefined
      ? {}
      : {
          automation: {
            id: made.slice(0, 200),
            ...(known === null
              ? {}
              : {
                  ...(known.name ? { name: cut(input.clean(known.name), 200) } : {}),
                  project: known.project.slice(0, 100),
                }),
          },
        }),
  }
}

/** What the `Threads` row wears; undefined where nothing is new, so nought is never drawn. */
export function unreadOut(
  area: ThreadsIn['area'],
): { followed?: number; unread: number } | undefined {
  const { followed, unread } = unreadThreads(area)
  return unread === 0 ? undefined : { ...(followed === 0 ? {} : { followed }), unread }
}

/** The list across the channels, from the top or after the row `after`, and the order Catch up goes in. */
export function unreadThreadsOut(
  input: ThreadsIn,
  after: string | null,
  most: number = UNREAD_ROWS_MOST,
): UnreadThreadsOut {
  const all = unreadThreads(input.area)
  // A row that left the list since is found nowhere: from the top again, never an empty page.
  const at = after === null ? -1 : all.list.findIndex((one) => one.thread.key === after)
  const rest = all.list.slice(at + 1)
  const rows = rest.slice(0, most)
  return {
    threads: rows.map(({ thread, channel }) => ({
      thread: threadOut(thread, input),
      channel: underOut(channel, input.clean),
    })),
    left: rest.length - rows.length,
    followed: all.followed,
    unread: all.unread,
    catchUp: all.catchUp
      .slice(0, CATCH_UP_ORDER)
      .map(({ thread, group }) => ({ thread: thread.key, group })),
    upTo: newestLine(input.fold),
    why: null,
  }
}

/** One thread's card: everything new in it, cut at the newest end so its answer reads only what it shows. */
export function catchUpOut(
  input: ThreadsIn,
  key: string,
  waiting: Parameters<typeof threadLineOut>[2],
  most: number = CARD_LINES_MOST,
): CatchUpOut {
  const none = (why: string): CatchUpOut => ({
    thread: null,
    channel: null,
    lines: [],
    from: null,
    upTo: null,
    left: 0,
    why,
  })
  const thread = input.fold.byKey.get(key)
  if (thread === undefined) return none('there is no such thread')
  const card = catchUpCard(thread, most)
  if (card === null) return none('Nothing in it is new.')
  const filed = [
    ...input.area.channels.filter((one) => one.key === thread.home),
    ...input.area.channels,
  ]
  const channel = filed.find((one) => one.threads.some((each) => each.key === key))
  return {
    thread: threadOut(thread, input),
    channel: channel === undefined ? null : underOut(channel, input.clean),
    lines: card.lines.map((line) => threadLineOut(line, thread, waiting, input)),
    from: card.from,
    upTo: card.upTo,
    left: card.left,
    why: null,
  }
}

/** What is new in a thread's view: what its `keep` and `read` name. Absent where nothing is. */
export function unseenOut(thread: Thread): { unseen?: { from: number; upTo: number } } {
  const unseen = unseenIn(thread)
  return unseen === null ? {} : { unseen }
}

/**
 * Which line of a view NEW stands over: the first new one — or, where that is an agent's reply
 * drawn from its own record, those words: the last it said by then. -1 where none here is.
 */
export function firstNewAt(
  thread: Thread,
  lines: readonly { at: string; of: unknown }[],
  iso: (ms: number) => string,
): number {
  const first = thread.fresh[0]
  if (first === undefined) return -1
  const own = lines.findIndex((one) => one.of === first)
  if (own >= 0) return own
  const said = iso(first.at)
  return lines.findLastIndex((one) => one.of === null && one.at <= said)
}
