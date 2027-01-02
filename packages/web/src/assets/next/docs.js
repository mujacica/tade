// Documents as the Desk says them: one row for each that waits on a person, the
// words of a decision, and a document read a piece at a time. Pure but for the
// reader's asking, which touches nothing on the page (`test/desk-docs.test.ts`).

import { docRow, nameOf } from './folds.js'
import { askInTime } from './in-time.js'
import { inFilter } from './place.js'
import { momentSaid } from './work.js'

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

/** What closing a document does, not what it is called in the record: said under it and in the list. */
export const CLOSE_WORD = 'Close, nothing to do'

/** Where one is asked for: this machine's own route, the only one a page reads. */
export function docPath(kind, asked) {
  const path = {
    list: '/api/documents',
    piece: '/api/document/read',
    picture: '/api/document/picture',
    page: '/api/document/page',
    scripts: '/api/document/scripts',
    tile: '/api/document/tile',
    small: '/api/document/small',
    files: '/api/document/files',
    file: '/api/document/file',
    film: '/api/document/film',
    captions: '/api/document/captions',
    versions: '/api/document/versions',
  }[kind]
  return `${path}?${new URLSearchParams(asked)}`
}

const DRAWN = [
  // An `.svg` can carry a script, so it is drawn as a page is: in the closed frame.
  ['page', /\.(html?|svg)$/i],
  ['markdown', /\.(md|markdown|mdx)$/i],
  ['picture', /\.(png|jpe?g|gif|webp|ico|heic)$/i],
  ['pdf', /\.pdf$/i],
  ['table', /\.csv$/i],
  ['film', /\.(mp4|m4v)$/i],
]

/** How one is drawn, by its name: a page as itself, markdown as it reads, anything else as typed. */
export const drawnAs = (name) => DRAWN.find(([, is]) => is.test(name))?.[0] ?? 'plain'

const KINDS = {
  ...{ page: 'Page', markdown: 'Document', picture: 'Picture', pdf: 'PDF', table: 'Table' },
  film: 'Film',
}

/** What one is, in a word, by its name: `Page`, `Document`, `DOCX`. */
export const kindWord = (name) => KINDS[drawnAs(name)] ?? (extOf(name).toUpperCase() || 'File')

/** Its type as its name says it: `pdf`, or nothing. */
export const extOf = (name) => /[^./]\.([a-z0-9]{1,12})$/i.exec(name)?.[1].toLowerCase() ?? ''

/**
 * The window an `.html` document is in, drawn in `pages`, or undefined: one that runs is in a page
 * of its own inside the frame (`document-run.ts`'s `runningAround`).
 */
export function docWindow(pages) {
  const frame = pages.querySelector('iframe')
  return frame?.getAttribute('data-runs') === null ? frame.contentWindow : frame?.contentWindow?.[0]
}

/** The projects a list is over by its address: a scope's, `p:` and one project's, or null for every one. */
export function projectsUnder(scopes, at) {
  if (at === '') return null
  if (at.startsWith('p:')) return [at.slice(2)]
  return scopes.find((one) => one.id === at)?.projects ?? []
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

/** Whose it is and when it was written, and how long it is. */
export function wroteSaid(doc, now) {
  return [doc.task.slice(0, doc.task.indexOf('/')), momentSaid(doc.at, now), sizeSaid(doc.bytes)]
    .filter((one) => one !== '')
    .join(' · ')
}

/** The queued work that waits for one to be approved, by name. */
export function startsOf(rows, doc) {
  return rows
    .filter((row) => (row.queued?.state?.approval ?? []).includes(doc.task) === true)
    .map((row) => row.name)
}

/**
 * The list, undecided first. `documents` is what the machine's list said; `rows`
 * has the undecided ones as they are now, so one that came since is in it already.
 */
export function docSections(documents, rows, place, now, projects = null) {
  const all = new Map()
  for (const doc of documents) {
    const row = rowOf(doc, now)
    all.set(row.key, row)
  }
  for (const row of rows) if (row.kind === 'doc') all.set(row.key, row)
  const shown = [...all.values()].filter(
    (row) => inFilter(place, row) && (projects === null || projects.includes(row.project)),
  )
  const newest = (a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.key < b.key ? -1 : 1)
  const open = shown.filter((row) => row.doc.decided === null && !row.doc.loose).sort(newest)
  const over = shown.filter((row) => row.doc.decided !== null).sort(newest)
  return [
    { key: 'open', word: 'To decide', open: true, rows: open },
    { key: 'over', word: 'Decided', open: true, rows: over },
    {
      key: 'loose',
      word: 'Files beside them',
      open: true,
      rows: shown.filter((row) => row.doc.loose).sort(newest),
    },
  ].filter((section) => section.rows.length > 0)
}

/** A document's row in the list, said as it was decided where it was. */
function rowOf(doc, now) {
  const row = docRow(doc)
  // Nobody handed it over, so nothing is asked about it.
  if (doc.loose) return { ...row, group: 'off', what: `Written by ${nameOf(doc.task)}` }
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
  /** Only how it stands is being asked, or the new one is being read behind this: nothing to say. */
  quiet: false,
  failed: false,
  moved: false,
  /** The new one was asked for since the last look: not again before the next. */
  waits: false,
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

  const askOf = (from, file) => ({ ...of, from: String(from), file })

  async function read(from, ask, quiet = false) {
    const mine = turn
    held.reading = true
    held.quiet = quiet
    // Asked only how it stands, no answer changes nothing: it is asked again.
    if (!quiet) held.failed = false
    const answer = await askInTime(ctx.ask, docPath('piece', askOf(from, held.file)))
    if (mine !== turn) return
    held.reading = false
    const body = answer.status === 200 ? answer.body : null
    held.quiet = false
    if (body !== null) {
      held.failed = false
      ask(body)
    } else if (!quiet) held.failed = true
    changed()
  }

  function take(body) {
    if (body.why === 'moved') {
      again()
      return
    }
    fill(held, body)
  }

  function fill(into, body) {
    into.row = body.row ?? into.row
    into.why = body.why
    into.next = body.why === null ? body.next : null
    if (body.file !== '') into.file = body.file
    if (body.why !== null) return
    into.bytes = body.bytes
    if (body.from === 0) into.house = body.house ?? null
    if (body.words !== '') into.pieces.push({ key: String(body.from), words: body.words })
  }

  /** The new one in place of this, once as much of it is read: nothing goes blank or moves meanwhile. */
  async function renew() {
    if (of === null || held.reading) return
    turn += 1
    const mine = turn
    const was = held
    const made = fresh()
    was.reading = was.quiet = true
    do {
      const answer = await askInTime(ctx.ask, docPath('piece', askOf(made.next, made.file)))
      if (mine !== turn) return
      const body = answer.status === 200 ? answer.body : null
      if (body === null || body.why === 'moved') {
        // Still being written, or nobody answered: this one stays, and it is asked again.
        was.reading = was.quiet = false
        was.moved = was.waits = true
        return changed()
      }
      fill(made, body)
    } while (made.next !== null && made.pieces.length < was.pieces.length)
    // Once a look and no more, whatever its row says meanwhile.
    made.waits = true
    held = made
    changed()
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
      const same = ['task', 'name', 'version'].every((key) => one[key] === of?.[key])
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
    renew,
    /** Ask how it stands now, with none of its words: what is being read stays. `quiet`: nobody pressed for it. */
    look(quiet = false) {
      if (of === null || held.reading) return
      held.waits = false
      const stands = (body) => {
        if (body.why === 'moved') {
          held.moved = true
          return
        }
        held.row = body.row ?? held.row
        if (body.why !== null) {
          held.why = body.why
          held.next = null
        }
      }
      void read(held.bytes, stands, quiet)
    },
  }
}
