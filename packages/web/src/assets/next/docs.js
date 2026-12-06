// Documents as the Desk says them: one row for each that waits on a person, the
// words of a decision, and a document read a piece at a time. Pure but for the
// reader's asking, which touches nothing on the page (`test/desk-docs.test.ts`).

import { docRow, nameOf } from './folds.js'
import { askInTime } from './in-time.js'
import { inFilter } from './place.js'
import { momentSaid } from './work.js'

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

/** Where one is asked for: this machine's own route, or another's through this one. */
export function docPath(machine, kind, asked) {
  const path =
    machine === ''
      ? { list: '/api/documents', piece: '/api/document/read', picture: '/api/document/picture' }[
          kind
        ]
      : `/api/there/documents/${encodeURIComponent(machine)}/${kind}`
  return `${path}?${new URLSearchParams(asked)}`
}

/** What was decided of one, or an empty line where nobody has. */
export function decidedSaid(doc, now) {
  if (doc.decided === null) return ''
  const { by, at, approved, words } = doc.decided
  const said = words === null ? '' : words.words
  const who = capital(by)
  const when = momentSaid(at, now)
  if (!approved) return `${who} decided, ${when}: ${said}`
  return said === '' || said === 'Approved'
    ? `${who} approved it, ${when}`
    : `${who} approved it, ${when}: ${said}`
}

/** A size in words. */
export function sizeSaid(bytes) {
  if (bytes === null) return ''
  if (bytes < 1_000) return `${bytes} bytes`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** Who wrote it and when, and how long it is. */
export function wroteSaid(doc, now) {
  return [`Written by ${nameOf(doc.task)}`, momentSaid(doc.at, now), sizeSaid(doc.bytes)]
    .filter((one) => one !== '')
    .join(', ')
}

/** The queued work on its machine that waits for one to be approved, by name. */
export function startsOf(rows, doc, machine) {
  return rows
    .filter(
      (row) =>
        row.machine === machine && (row.queued?.state?.approval ?? []).includes(doc.task) === true,
    )
    .map((row) => row.name)
}

/** The undecided documents of one task, out of the rows: what a queue row can approve. */
export const docsOf = (rows, task, machine) =>
  rows.filter((row) => row.kind === 'doc' && row.machine === machine && row.doc.task === task)

/**
 * The list, undecided first. `held` is what each machine's list said; `rows` has
 * the undecided ones as they are now, so one that came since is in it already.
 */
export function docSections(held, rows, place, now) {
  const all = new Map()
  for (const [machine, list] of held) {
    for (const doc of list.documents) {
      const row = rowOf(machine, doc, now)
      all.set(row.key, row)
    }
  }
  for (const row of rows) if (row.kind === 'doc') all.set(row.key, row)
  const shown = [...all.values()].filter((row) => inFilter(place, row))
  const newest = (a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.key < b.key ? -1 : 1)
  const open = shown.filter((row) => row.doc.decided === null).sort(newest)
  const over = shown.filter((row) => row.doc.decided !== null).sort(newest)
  return [
    { key: 'open', word: 'To decide', open: true, rows: open },
    { key: 'over', word: 'Decided', open: true, rows: over },
  ].filter((section) => section.rows.length > 0)
}

/** A document's row in the list, said as it was decided where it was. */
function rowOf(machine, doc, now) {
  const row = docRow(machine, doc, true)
  if (doc.decided === null) return row
  return { ...row, group: 'done', what: decidedSaid(doc, now) }
}

const fresh = () => ({
  row: null,
  pieces: [],
  next: 0,
  file: '',
  bytes: 0,
  why: null,
  reading: false,
  failed: false,
  moved: false,
})

/**
 * One document, read a piece at a time. Written again while it is read, nothing
 * of it is drawn under what came before: before its end it is started again, and
 * after it the reader says so (`moved`) and is asked to.
 */
export function readerOf(ctx, changed) {
  let of = null
  let held = fresh()
  /** Counts up with each document opened, so nothing of one is drawn for another. */
  let turn = 0

  async function read(from, ask) {
    const mine = turn
    held.reading = true
    held.failed = false
    const asked = { task: of.task, name: of.name, from: String(from), file: held.file }
    const answer = await askInTime(ctx.ask, docPath(of.machine, 'piece', asked))
    if (mine !== turn) return
    held.reading = false
    const body = answer.status === 200 ? answer.body : null
    if (body === null) held.failed = true
    else ask(body)
    changed()
  }

  function take(body) {
    if (body.why === 'moved') {
      again()
      return
    }
    held.row = body.row ?? held.row
    held.why = body.why
    held.next = body.why === null ? body.next : null
    if (body.why !== null) return
    held.file = body.file
    held.bytes = body.bytes
    if (body.words !== '') held.pieces.push({ key: String(body.from), words: body.words })
  }

  function again() {
    turn += 1
    held = fresh()
    void read(0, take)
  }

  return {
    held: () => held,
    /** Open one, where it is not the one open already. */
    open(one) {
      const same =
        of !== null && one.machine === of.machine && one.task === of.task && one.name === of.name
      if (same) return
      of = one
      again()
    },
    close() {
      turn += 1
      of = null
      held = fresh()
    },
    /** The next piece, where there is one and nothing is being read. */
    more() {
      if (of === null || held.reading || held.failed || held.next === null) return
      void read(held.next, take)
    },
    retry() {
      held.failed = false
      if (held.next !== null) void read(held.next, take)
      else this.look()
    },
    again,
    /** Ask how it stands now, with none of its words: what is being read stays. */
    look() {
      if (of === null || held.reading) return
      void read(held.bytes, (body) => {
        if (body.why === 'moved') {
          held.moved = true
          return
        }
        held.row = body.row ?? held.row
        if (body.why !== null) {
          held.why = body.why
          held.next = null
        }
      })
    },
  }
}
