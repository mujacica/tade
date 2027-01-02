// The Inbox as the Desk holds it between paints: its rows, where each was
// first drawn, what was answered here a moment ago, the card in front and the
// question sheet. Out of `boot.js`, which keeps the address and the paint and
// asks this for the Inbox's part of each.
//
// What is pure about the Inbox is `inbox.js`; this is the state over it.

import { attentionAfter, countShown, notify } from '../attention.js'
import { crossed } from './folds.js'
import {
  agentOf,
  answeredRows,
  cardIn,
  cardQueue,
  inboxGroupOf,
  inboxOf,
  itemIdOf,
  needCount,
  nextOf,
  questionIn,
  seenIn,
  thereRows,
} from './inbox.js'
import { inboxCardOf } from './inbox-card.js'
import { answerOn, sayLooked } from './inbox-press.js'
import { onCard, onDocOfCard } from './place.js'
import { placesIn } from './rail.js'

/**
 * How long an item answered here is kept out of the card's turn while the
 * machine still says it waits: past it, it is back, because the answer did not take.
 */
const ANSWERED_HOLDS_MS = 30_000

/** What a notification says after its status: who asks and the question alone, else its row's name. */
const toldOf = (row) =>
  row.waiting?.asked && questionIn(row.waiting) !== ''
    ? `${agentOf(row)}: ${questionIn(row.waiting)}`
    : row.name

/** The desktop's reading of an agent's reason, for a row with no folded Waiting. */
function kindOfReason(reason) {
  // A lane question comes first: its reason begins with the approval wording.
  if (reason.startsWith('wants approval: a question in its lane:')) return 'asked'
  if (/^(wants approval|asking to run)/.test(reason)) return 'approval'
  return /\bquestion\b/.test(reason) ? 'asked' : 'blocked'
}

/** The status kind of any Inbox row, including one an older machine did not fold. */
export function noticeKindOf(row) {
  if (row.waiting) return row.waiting.key?.startsWith('reminder:') ? 'reminder' : row.waiting.kind
  const agent = row.there?.agent ?? row.task
  const group = inboxGroupOf(row)
  if (row.group === 'fail' || agent?.mark === 'failed' || row.asked?.state === 'failure')
    return 'stuck'
  if (agent?.approval != null) return 'approval'
  if (agent?.question === true) return 'asked'
  if (group === 'stuck' || agent?.stalled === true) return 'stuck'
  if (group === 'red' || agent?.checks?.state === 'fail') return 'red'
  if (row.kind === 'ask') return 'request'
  if (row.kind === 'doc') return 'document'
  if (row.kind === 'review') return 'proposal'
  const reason = agent?.reason ?? row.what
  if (typeof reason !== 'string') return agent == null ? undefined : 'blocked'
  return kindOfReason(reason)
}

/**
 * The Inbox's held state over `ctx`. `place()` is the address as it is now,
 * `go(next, how)` moves it, and `replace(next)` writes it without a step.
 */
export function inboxHeldOf(ctx, { place, go, replace, keyOf, monogramOf }) {
  /** The Inbox's rows: this machine's, then what waits at every other place on the rail. */
  let rows = []
  /** Where each row was first drawn, so none moves under a finger (`seenIn`). */
  const seen = new Map()
  /** What this page said was looked at (`item@was`), so a look is one request and never one a paint. */
  const looked = new Set()
  /** What was answered from the card, by its id, and when. */
  const answeredHere = new Map()
  /** The card's items, in order, as last drawn: where an item that went was (`cardIn`). */
  let cardBefore = []
  /** Whether the page has been told what waits yet. */
  let had = false
  const skipped = () => new Set(answeredHere.keys())

  const card = inboxCardOf(ctx, {
    // Stepped to another card, an answer still held stays held and its Undo with it.
    step: (id) => go({ ...place(), task: null, item: id }, onCard(place()) ? 'replace' : 'push'),
    /** Answered with the one in front (a thread's Take all): out of the card's turn, nowhere moved. */
    skip: (id) => {
      answeredHere.set(id, Date.now())
    },
    /** Taken back, or refused: in the card's turn and every count again. */
    unanswered: (id) => {
      answeredHere.delete(id)
      ctx.paint?.()
    },
    answered: (id) => {
      const queue = cardQueue(inboxOf(rows, place(), seen, Date.now()), skipped())
      const following = nextOf(queue, id)
      answeredHere.set(id, Date.now())
      // The next one is in front at once; on a phone with nothing after it, the list.
      const to = following === null || itemIdOf(following) === id ? null : itemIdOf(following)
      go({ ...place(), task: null, item: to }, 'replace')
    },
  })

  /**
   * A question put with `tade_ask` whose answers do not fit on its row,
   * answered in a sheet over the Inbox: read the first time one is opened
   * (`later.js`'s reason), so a phone that never needs it never pays for it.
   */
  let questions = null
  ctx.askQuestion = async (row, question) => {
    if (questions === null) {
      let made = null
      try {
        made = (await import('./question-sheet.js')).questionSheetOf
      } catch (err) {
        // A machine that is away cannot hand over the sheet: said, with why, and asked again on a press.
        const why = err instanceof Error ? err.message : String(err)
        ctx.announce(`The question could not be opened, as the machine did not answer (${why}).`)
        return
      }
      if (questions === null) {
        questions = made((typed) => answerOn(ctx, 'question', null, typed))
        document.body.append(questions.node)
      }
    }
    questions.open(question, row)
  }

  /** The badge's count as last shown, the attention fold, and what waited at the last paint. */
  let badged = -1
  let noticed = null
  let wanted = null
  /**
   * The Inbox pulses while something has just arrived, then settles to its steady violet: a class
   * on the body the rail's tile and the phone's tab read, taken off when the pulse is over.
   */
  let settling = null
  const pulseIn = (now) => {
    document.body.classList.toggle('inbox-arrived', now.pulsing)
    // A reminder is the softer pulse: something has waited unseen for minutes.
    document.body.classList.toggle('inbox-reminded', now.kind === 'reminder')
    if (!now.pulsing || settling !== null) return
    settling = setTimeout(() => {
      settling = null
      document.body.classList.remove('inbox-arrived', 'inbox-reminded')
    }, now.until - Date.now())
  }
  /** The rows as this page has answered them, before the machine's next snapshot. */
  const effective = (from = rows) => {
    const skip = skipped()
    return from.filter((row) => !skip.has(itemIdOf(row)))
  }
  /** What waits on the person in those rows: the one projection every count reads. */
  const waiting = (from = rows) =>
    effective(from).filter((row) => {
      const group = inboxGroupOf(row)
      return group !== null && group !== 'tade' && group !== 'later'
    })
  /** The tile's unseen and Tade-decided figures from those same rows. */
  const face = (total) => {
    const all = effective()
    const folded = all.map((row) => row.waiting).filter((one) => one != null)
    const people = folded.filter((one) => one.owner === 'person')
    const unseen = people.filter((one) => !one.seen).length + Math.max(0, total - people.length)
    const tade = folded.filter((one) => one.owner === 'orchestrator').length
    return { total, unseen: Math.min(total, unseen), tade }
  }

  return {
    card,
    /**
     * What needs you everywhere, filtered or not: the tab's title, its icon and the home screen's
     * badge, a pulse on the Inbox when something new waits, and a notification where this browser
     * was allowed to show one (`attention.js`). Only once the machine has said (`had`): arriving is
     * not news. Hands back what crossed since the last paint, for the page to announce, or ''.
     */
    heed(had, looking) {
      const need = waiting()
      if (need.length !== badged) {
        badged = need.length
        countShown(badged, '/assets/icon-192.png')
      }
      if (!had) return ''
      // When it asks for the eye is the window's rule (`inbox-attention.js`): a row's own fold says
      // whose it is and whether it was seen, and nothing moves while the Inbox is in front of you.
      noticed = attentionAfter(
        noticed,
        need.map((row) => ({
          key: row.key,
          title: toldOf(row),
          ...(row.waiting ? { rev: row.waiting.rev, seen: row.waiting.seen } : {}),
          kind: noticeKindOf(row),
        })),
        Date.now(),
        { looking },
      )
      pulseIn(noticed)
      if (noticed.came.length > 0)
        notify(noticed.came).catch((err) =>
          ctx.announce(`This browser would not show the notification: ${err?.message ?? err}.`),
        )
      const said = crossed(wanted, need)
      wanted = need.map(({ key, name }) => ({ key, name }))
      return said
    },
    /** This paint's rows: the page's own and every other place's, each first drawn where it was. */
    rows(own, places, now) {
      rows = [...own, ...thereRows(placesIn(places), keyOf, monogramOf)]
      // Expire before any consumer reads this paint's rows, not later while
      // the card advances: every count and list sees the same held set.
      const still = new Set(rows.map((row) => itemIdOf(row)))
      for (const [id, at] of answeredHere)
        if (!still.has(id) || now - at > ANSWERED_HOLDS_MS) answeredHere.delete(id)
      seenIn(seen, rows, now)
      return rows
    },
    /**
     * The Inbox is in front of somebody: what waits on them here is written as
     * seen, as the window writes what is on its screen (`inbox_seen`).
     */
    look() {
      void sayLooked(ctx, effective(), looked)
    },
    /** The same rows without this page's held answers, for a screen's own figures. */
    effectiveRows: (from = rows) => effective(from),
    /** How many wait on the person, inside the filter `at` or everywhere. */
    need: (at = null, from = rows) => needCount(waiting(from), at),
    /** One other machine's count, from its rows in this same projection. */
    needThere: (place) =>
      place.inbox == null
        ? null
        : needCount(
            waiting(
              rows.filter(
                (row) =>
                  row.there?.place?.id === place.id ||
                  (row.machine != null && row.machine === place.name),
              ),
            ),
          ),
    /** The groups of what is in it, as the tile counts them (`inboxGroupOf`). */
    groups: () =>
      effective()
        .map((row) => ({ group: inboxGroupOf(row) }))
        .filter((one) => one.group),
    /** What waits on the person, for the title and the pulse. */
    waiting,
    /** The unseen and Tade-decided parts of the tile, over the same effective rows. */
    face,
    /** The sections inside the place's filter, with what was answered at their foot. */
    sections(store, now) {
      had = store.had
      const done = answeredRows(store.inbox, keyOf, now)
      return inboxOf(effective(), place(), seen, now, done, store.inbox?.left ?? null)
    },
    /**
     * The card, where the Inbox has the pane: the item the address names, or
     * on a wide screen the first that waits. An item that went — answered here
     * or anywhere — gives its place to the one after it, and the address follows.
     */
    front(sections, now, alone) {
      const queue = cardQueue(sections, skipped())
      const at = place()
      // A file opened from its card: that item and no other, as it can be answered over it. One
      // that went is not followed until the card is in front again.
      if (onDocOfCard(at)) {
        const of = queue.find((one) => itemIdOf(one) === at.item) ?? null
        return { row: of, queue }
      }
      const wanted = at.view === 'you' && at.task === null && (at.item !== null || !alone)
      const row = wanted ? cardIn(queue, at.item, cardBefore) : null
      cardBefore = queue.map(itemIdOf)
      // The address says what is in front, so a reload lands on it. Before the first snapshot nothing
      // is known to have gone, and a notification's item is not given up for another.
      if (had && at.item !== null && wanted && itemIdOf(row ?? { key: '' }) !== at.item)
        replace({ ...at, item: row === null ? null : itemIdOf(row) })
      return { row, queue }
    },
  }
}
