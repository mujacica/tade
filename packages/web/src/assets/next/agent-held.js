// One agent's events, as this page holds them: one unbroken stretch of its
// record, from where somebody read back to, to where it has got to. Pure:
// pages and frames in, events in order out (`test/desk-agent.test.ts`).
//
// Each event has a number, and the number says where it belongs. The same one
// twice is kept once, and a page of another record throws everything away: the
// numbers of two records mean nothing to each other.

/** The sentence for why there is nothing, where there is nothing. */
export const WHY = {
  none: 'No agent has run here yet.',
  off: 'This Tade does not read what its agents say.',
  busy: 'The machine is reading too much at once. Trying again.',
  unread: 'What it said could not be read just now. Trying again.',
  down: 'That machine is not answering. Trying again.',
  older: 'The Tade on that machine does not send this yet. Update Tade there.',
  'not linked': 'That machine links to this one, so this one cannot read what is there.',
  silent: 'The machine did not answer. Trying again.',
}

/** Whether asking again may help. */
export const PASSES = ['busy', 'unread', 'down', 'silent']

export function heldOf() {
  let record = null
  let events = []
  let known = new Set()
  /** Where a run of steps may not be joined over: the first event of each page read back. */
  let breaks = new Set()
  let earlier = null
  let next = -1
  let more = false

  /** Put these in. Nearly always they all go before or after what is here. */
  function put(list) {
    const fresh = list.filter((one) => Number.isFinite(one?.n) && !known.has(one.n))
    if (fresh.length === 0) return false
    for (const one of fresh) known.add(one.n)
    const first = fresh[0].n
    const last = events.at(-1)?.n ?? -1
    if (first > last) events = [...events, ...fresh]
    else events = [...fresh, ...events]
    if (events.some((one, at) => at > 0 && events[at - 1].n > one.n))
      events.sort((a, b) => a.n - b.n)
    return true
  }

  return {
    clear() {
      record = null
      events = []
      known = new Set()
      breaks = new Set()
      earlier = null
      next = -1
      more = false
    },
    /** The newest page, or the page at a place somebody went to: all that is held. */
    start(page) {
      this.clear()
      record = page.record
      put(page.events)
      earlier = page.earlier
      next = page.next
      more = page.more === true
    },
    /** The page before the oldest. False where it is of another record. */
    before(page) {
      if (page.reset === true || page.record !== record) return false
      if (events.length > 0) breaks.add(events[0].n)
      put(page.events)
      earlier = page.earlier
      return true
    },
    /** What came after the newest, out of a page or a frame. False where it is of another record. */
    after(page) {
      if (page.reset === true || (record !== '' && page.record !== record)) return false
      // A record that was not there yet when it was first asked for.
      record = page.record
      put(page.events)
      if (Number.isFinite(page.next)) next = Math.max(next, page.next)
      more = page.more === true
      return true
    },
    /** Let go of the oldest, where there are more than `most`: they are read back when wanted. */
    trim(most) {
      if (events.length <= most) return
      events = events.slice(-Math.ceil(most / 2))
      known = new Set(events.map((one) => one.n))
      breaks = new Set([...breaks].filter((n) => known.has(n)))
      earlier = events[0].n
    },
    all: () => events,
    has: (n) => known.has(n),
    breaks: () => breaks,
    record: () => record,
    /** The number to read back before; null at the beginning of it. */
    earlier: () => earlier,
    /** The number everything up to is here. */
    next: () => next,
    /** The end of this is not the end of the record: somebody went to a place further back. */
    more: () => more,
  }
}
