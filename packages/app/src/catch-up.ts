import {
  catchUpCard,
  type Thread,
  type ThreadArea,
  type ThreadFold,
  type ThreadLine,
  type UnreadThreads,
  unreadThreads,
} from '@tade/core/pure'

// The Threads place's list of what is new across every channel, and catching up on it a thread at
// a time: what this window keeps of them while they are open, and where each answer goes next.
// Which threads are new, their order and what an answer writes are `@tade/core`'s.
//
// Pure: no clock, no I/O.

/** The list across the channels, while it is what the Threads place shows. */
export interface UnreadView {
  /** The row the keys are on, by its thread. */
  pick: string | null
  /** How far it is scrolled, from its top: kept while a thread is open over it. */
  scroll: number
  /** Drawn where the picked row is in view, until somebody scrolls it. */
  follow?: true
  /**
   * The rows in the order they stood as one was opened: opening it reads it, and the list must
   * not move under somebody who comes back to it.
   */
  held?: readonly string[]
  /** What *Mark all as read* said, and the mark its Undo takes back. */
  marked?: { id: string; said: string }
  catching?: CatchingUp
}

/** A thread's card as it was put up: a line said after `upTo` is not on it, so no answer reads it. */
export interface CardUp {
  thread: string
  from: number
  upTo: number
}

/** One answer given, and the card it was given to: what Undo goes back to. */
export interface CardDone extends CardUp {
  answer: 'read' | 'kept'
  at: number
}

export interface CatchingUp {
  /** The threads in the order they were new as it began: its length is the 12 in `3 of 12`. */
  order: readonly string[]
  at: number
  /** The card in front; null at the end. */
  card: CardUp | null
  done: readonly CardDone[]
  /** What the last press said. */
  said?: string
}

/** Asked by the rail, the side and the list in one frame, of one fold. */
const asked = new WeakMap<object, UnreadThreads>()

/** What is new across the channels (`unreadThreads`), worked out once for a fold. */
export function newIn(area: Pick<ThreadArea, 'channels'>): UnreadThreads {
  const known = asked.get(area)
  if (known !== undefined) return known
  const found = unreadThreads(area)
  asked.set(area, found)
  return found
}

/** The list's threads as it draws them: core's order, or the one held, what came since on top. */
export function listed(
  view: Pick<UnreadView, 'held'>,
  facts: { area: Pick<ThreadArea, 'channels'>; fold: Pick<ThreadFold, 'byKey'> },
): readonly Thread[] {
  const now = newIn(facts.area).list.map((one) => one.thread)
  if (view.held === undefined) return now
  const held = new Set(view.held)
  const stood = view.held.flatMap((key) => {
    const thread = facts.fold.byKey.get(key as Thread['key'])
    return thread === undefined || thread.muted || thread.archived ? [] : [thread]
  })
  return [...now.filter((one) => one.unread > 0 && !held.has(one.key)), ...stood]
}

/** The thread whose card is in front, by its key, or null: none is, or a thread is open over it. */
export function cardInFront(threads: { thread: string | null; all?: UnreadView }): string | null {
  return threads.thread === null ? (threads.all?.catching?.card?.thread ?? null) : null
}

/** The first thread from `at` on with something new, and its card: one read elsewhere is passed by. */
function cardFrom(
  order: readonly string[],
  at: number,
  fold: Pick<ThreadFold, 'byKey'>,
): Pick<CatchingUp, 'at' | 'card'> {
  for (let i = at; i < order.length; i++) {
    const thread = fold.byKey.get(order[i] as Thread['key'])
    if (thread === undefined || thread.muted || thread.archived) continue
    const card = catchUpCard(thread)
    if (card !== null)
      return { at: i, card: { thread: thread.key, from: card.from, upTo: card.upTo } }
  }
  return { at: order.length, card: null }
}

/** Catching up from the start, or null where nothing is new. */
export function caughtFrom(facts: {
  area: Pick<ThreadArea, 'channels'>
  fold: Pick<ThreadFold, 'byKey'>
}): CatchingUp | null {
  const order = newIn(facts.area).catchUp.map((one) => one.thread.key)
  const first = cardFrom(order, 0, facts.fold)
  return first.card === null ? null : { order, ...first, done: [] }
}

/**
 * The card after an answer. What came while one was read, or did not fit on it, is the same
 * thread's next card; one kept unread, or opened — which reads all of it — goes on to the next.
 */
export function answered(
  was: CatchingUp,
  answer: CardDone['answer'] | 'opened',
  fold: Pick<ThreadFold, 'byKey'>,
  said?: string,
): CatchingUp {
  if (was.card === null) return was
  return {
    order: was.order,
    ...cardFrom(was.order, answer === 'read' ? was.at : was.at + 1, fold),
    done: [...was.done, { ...was.card, answer: answer === 'kept' ? 'kept' : 'read', at: was.at }],
    ...(said === undefined ? {} : { said }),
  }
}

/** Back to the card the last answer was given to. */
export function undone(was: CatchingUp, fold: Pick<ThreadFold, 'byKey'>, said: string): CatchingUp {
  const last = was.done.at(-1)
  if (last === undefined) return was
  return {
    order: was.order,
    ...cardFrom(was.order, last.at, fold),
    done: was.done.slice(0, -1),
    said,
  }
}

/** The same card, or the next where this one was read, muted or archived somewhere else meanwhile. */
export function settled(was: CatchingUp, fold: Pick<ThreadFold, 'byKey'>): CatchingUp {
  if (was.card === null) return was
  const now = cardFrom(was.order, was.at, fold)
  return now.card?.thread === was.card.thread && now.card.from === was.card.from
    ? was
    : { ...was, ...now }
}

/** The card in front put up afresh, as it stands now: coming back to it from a thread. */
export const putUp = (was: CatchingUp, fold: Pick<ThreadFold, 'byKey'>): CatchingUp =>
  was.card === null ? was : { ...was, ...cardFrom(was.order, was.at, fold) }

/** How many threads were read and how many kept, each by its last answer. */
export function tally(done: readonly CardDone[]): { read: number; kept: number } {
  const last = new Map(done.map((one) => [one.thread, one.answer]))
  const read = [...last.values()].filter((one) => one === 'read').length
  return { read, kept: last.size - read }
}

/**
 * What a card draws of its thread, oldest first: its new lines up to the last it was put up
 * with, the person's own among and after them; and how many came since, for its next card.
 */
export function onCard(
  thread: Pick<Thread, 'lines' | 'fresh'>,
  card: CardUp,
): { lines: readonly ThreadLine[]; later: number } {
  const fresh = new Set(thread.fresh.map((one) => one.seq))
  const own = (line: ThreadLine) => line.by === 'you' || line.by === 'device'
  return {
    lines: thread.lines.filter(
      (line) =>
        line.seq >= card.from &&
        (line.kind === 'said' || fresh.has(line.seq)) &&
        (line.seq <= card.upTo || (own(line) && line.kind === 'said')),
    ),
    later: thread.fresh.filter((one) => one.seq > card.upTo).length,
  }
}
