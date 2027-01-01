import type { PlaceKey } from './places.ts'
import type { Thread, ThreadLine } from './threads.ts'

// What a channel shows: the message each of its threads hangs from, oldest first, as Slack does.
//
// **Worked out from the threads, never stored**: a root is a thread's own first line
// (`Thread.root`), so a channel and its threads cannot say two things. A reply never moves its
// root — found instead by what is unread, or by sorting on the latest reply — and an archived
// thread's leaves the stream until a line brings it back.
//
// Pure: no I/O, no clock reads, no async.

/** How many messages one look at a channel carries. */
export const STREAM_PAGE = 50

/** How many who answered are named under a message. */
export const STREAM_FACES = 3

/** One message of a channel, with what hangs under it. */
export interface StreamRoot {
  thread: Thread
  line: ThreadLine
  /** Messages under it; null where that is not known. */
  replies: number | null
  replied: number | null
  /** The latest to answer, latest last, at most `STREAM_FACES`. */
  faces: readonly string[]
}

/** One look at a channel: its newest messages, or those before a cursor. */
export interface ChannelStream {
  roots: StreamRoot[]
  /** How many came before these, and the cursor that asks for them; null where none did. */
  left: number
  before: string | null
}

/** Where a message stands in its channel: when it was said, then its line's number where two share that. */
const orderOf = (line: ThreadLine): string =>
  `${String(line.at).padStart(15, '0')}~${String(line.seq).padStart(12, '0')}`

/** Whether a cursor is one (`ChannelStream.before`). */
export const isStreamCursor = (text: string): boolean => /^\d{15}~\d{12,16}$/.test(text)

/**
 * A channel's messages: the newest `most`, or the `most` before `before`. A message said between
 * two looks moves no cursor, so paging back neither repeats nor skips one.
 */
export function channelStream(
  threads: readonly Thread[],
  channel: PlaceKey,
  { before = null, most = STREAM_PAGE }: { before?: string | null; most?: number } = {},
): ChannelStream {
  const all: { at: string; root: StreamRoot }[] = []
  for (const thread of threads) {
    const line = thread.root
    if (line === null || thread.archived || !thread.channels.includes(channel)) continue
    const at = orderOf(line)
    if (before !== null && at >= before) continue
    const { replies, replied } = thread
    all.push({
      at,
      root: { thread, line, replies, replied, faces: thread.answered.slice(-STREAM_FACES) },
    })
  }
  all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const page = all.slice(Math.max(0, all.length - most))
  const left = all.length - page.length
  return {
    roots: page.map((one) => one.root),
    left,
    before: left > 0 ? (page[0]?.at ?? null) : null,
  }
}

/** The newest thing said in any of these threads, and the thread it was said in. */
export function newestSaid(
  threads: readonly Thread[],
): { thread: Thread; line: ThreadLine } | null {
  let newest: { thread: Thread; line: ThreadLine } | null = null
  for (const thread of threads) {
    const line = thread.lines.findLast((one) => one.kind === 'said')
    if (line !== undefined && line.at > (newest?.line.at ?? 0)) newest = { thread, line }
  }
  return newest
}

/** What waits for an answer in a thread: the line that asked, whom, and what it waits behind. */
export interface AskWaiting {
  line: number
  to: string
  at: number
  /** How many an orchestrator answers before it; 0 where none, and for an agent, which has no line. */
  ahead: number
  failed?: string
}

/** The latest `most` of a thread's open questions, oldest first; `ahead` counts what a line waits behind. */
export function asksWaiting(
  thread: Pick<Thread, 'asks'>,
  most: number,
  ahead: (to: string, line: number) => number,
): AskWaiting[] {
  return thread.asks.slice(-most).map(({ seq, to, at, failed }) => ({
    line: seq,
    to,
    at,
    ahead: failed === undefined && !to.includes('/') ? ahead(to, seq) : 0,
    ...(failed === undefined ? {} : { failed }),
  }))
}

/** What is happening in a thread now, for the end of its message's line: the first that is so. */
export type StreamState = 'asks' | 'failed' | 'thinking' | 'working'

/** An orchestrator on a thread now: whose turn it is, on which line, and what it does in it. */
export interface TalkIn {
  /** By id. */
  who: string
  /** The line it answers; null where it works on the thread in its main conversation. */
  seq: number | null
  /** In the agent rows' words; null while it only thinks. */
  doing: string | null
}

/** The orchestrator at work on a thread in its main conversation, for `streamState`. */
export const mainOf = (talk: TalkIn | null | undefined): string | null =>
  talk?.seq === null ? talk.who : null

/**
 * The line an orchestrator at work on a thread in its main conversation is said on, and when that
 * was: the person's newest, else the thread's first, else its last. 0 where it has none.
 */
export function mainLine(thread: Pick<Thread, 'lines' | 'root' | 'last'>): {
  line: number
  at: number
} {
  const line =
    thread.lines.findLast((one) => one.by === 'you' || one.by === 'device') ??
    thread.root ??
    thread.lines.at(-1)
  return { line: line?.seq ?? 0, at: line?.at ?? thread.last }
}

/** What an orchestrator does for one it is on: the line `seq`, or the thread itself where that is null. */
export const talkDoing = (
  talk: TalkIn | null | undefined,
  who: string,
  seq: number | null,
): string | null => (talk?.who === who && talk.seq === seq ? talk.doing : null)

/**
 * What is happening in a thread, and who it is about: a question to the person first, then an
 * answer that failed, then somebody asked and not answered yet, then an agent at work. Null where
 * nothing is. `main` is the orchestrator that works on it in its main conversation now, if one does.
 */
export function streamState(
  thread: Pick<Thread, 'waiting' | 'asks' | 'agents'>,
  working: (agent: string) => boolean = () => false,
  main: string | null = null,
): { state: StreamState; who: string | null } | null {
  if (thread.waiting > 0) return { state: 'asks', who: null }
  const failed = thread.asks.find((one) => one.failed !== undefined)
  if (failed) return { state: 'failed', who: failed.to }
  const asked = thread.asks[0]
  if (asked) return { state: 'thinking', who: asked.to }
  if (main !== null) return { state: 'working', who: main }
  const agent = thread.agents.find(working)
  return agent === undefined ? null : { state: 'working', who: agent }
}
