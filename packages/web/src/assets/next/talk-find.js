// Find's look through the whole conversation with Tade, read the first time
// Find looks there (`talk.js`'s `search`): what was said before the lines a
// page holds, asked of the machine a page at a time (`/api/chat/find`), and a
// line found opened where it was said, reading the record it is in.

import { toolNamed } from '../glyphs.js'
import { briefSaid } from './talk-items.js'

/** How many lines one look back for something finds before it waits to be asked for more. */
const FOUND_PAGE = 20
/** How often a machine busy with other searches is asked again, and how many times. */
const BUSY_MS = 1_000
const BUSY_TRIES = 5

/** Wait this long. */
const waited = (ms) => new Promise((done) => setTimeout(done, ms))

/** Whose line it is, in Find. */
const NAMED = { asked: 'You', tool: 'Step' }

/**
 * `on`: `ask`, `lines` (`talk-lines.js`), `good(answer)`, `draw()`,
 * `reveal(id)`, `readOlder(before)`, `reading()` the page being read,
 * `unfail()` and `said(words)` what opening a line is at.
 */
export function finderOf(on) {
  const { ask, lines, good, draw, reveal, readOlder, reading, unfail, said } = on
  /** The line being opened. */
  let finding = null

  /** Look through what was said before the lines held, a page at a time, until stopped. */
  function search(typed, heard) {
    const before = lines.from()
    const quit = new AbortController()
    /** The places in the record read so far, the newest first. */
    const pages = []
    const rows = []
    let from = null
    let to = null
    let going = false
    let done = before === null
    let bad = false
    const tell = () => {
      if (!quit.signal.aborted) heard({ rows, going, done, failed: bad, to })
    }
    async function one() {
      const query = new URLSearchParams({ q: typed, before })
      if (from !== null) query.set('from', from)
      for (let tries = 0; ; tries += 1) {
        const got = await ask('GET', `/api/chat/find?${query}`, undefined, quit.signal)
        if (got.body?.why !== 'busy' || tries === BUSY_TRIES || quit.signal.aborted) return got
        await waited(BUSY_MS)
      }
    }
    async function more() {
      if (going || done || quit.signal.aborted) return
      going = true
      bad = false
      tell()
      const enough = rows.length + FOUND_PAGE
      while (rows.length < enough && !done && !bad) {
        const got = await one()
        if (quit.signal.aborted) return
        if (!good(got)) bad = true
        else {
          pages.push(...got.body.pages)
          rows.push(...got.body.found.map((row) => hitOf(row, pages)))
          from = got.body.next
          to = got.body.to ?? to
          done = from === null
          tell()
        }
      }
      going = false
      tell()
    }
    void more()
    return { more, stop: () => quit.abort() }
  }

  const hitOf = (row, pages) => ({
    key: `said:${row.id}`,
    name: NAMED[row.kind] ?? 'Tade',
    said: row.kind === 'tool' ? `${toolNamed(row.tool)} ${briefSaid(row.said)}` : row.said,
    at: row.at,
    group: 'Said',
    open: () => open(row, pages.slice(0, Math.max(0, pages.indexOf(row.page)))),
  })

  /** Put a line that was found on the screen, reading what it needs. */
  async function open(row, newer) {
    const mine = {}
    finding = mine
    if (!lines.has(row.id)) said('Opening it…')
    await reading()
    const read =
      lines.has(row.id) ||
      (await (row.page === null ? readTo(row, mine) : readAt(row, newer, mine)))
    // Another was opened while this one was read.
    if (finding !== mine) return
    finding = null
    said(read ? '' : 'That part of the conversation could not be read. Find it again to try again.')
    if (!read) return
    unfail()
    draw()
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    reveal(row.id)
  }

  /** Back to a line the window holds. */
  async function readTo(row, mine) {
    for (let n = 0; n < 30 && !lines.has(row.id); n += 1) {
      const next = lines.next()
      if (next === null || finding !== mine || !(await readOlder(next.before))) break
    }
    return lines.has(row.id)
  }

  /** The stretch of the record a line is in. */
  async function readAt(row, newer, mine) {
    const query = new URLSearchParams({ page: row.page, around: row.id })
    const got = await ask('GET', `/api/chat/page?${query}`)
    if (finding !== mine || !good(got)) return false
    lines.stretch(got.body, newer)
    return lines.has(row.id)
  }

  // What agents said comes before it, read with this file rather than the page (`withAgents`).
  return { search: withAgents(ask, search), busy: () => finding !== null }
}

/** Find's deep look, with what agents said (`/api/said`) before it: each opens its agent's own. */
export function withAgents(ask, search) {
  return (typed, heard) => {
    const quit = new AbortController()
    let agents = []
    let said = { rows: [], going: true, done: false, failed: false, to: null }
    /** `asking`, `done`, `more` (not all read in) or `failed`. */
    let now
    const tell = () =>
      quit.signal.aborted ||
      heard({
        ...said,
        rows: [...agents, ...said.rows],
        going: said.going || now === 'asking',
        done: said.done && now === 'done',
        failed: said.failed || now === 'failed',
        agents: now === 'failed',
      })
    const look = () => {
      now = 'asking'
      tell()
      ask('GET', `/api/said?q=${encodeURIComponent(typed)}`, undefined, quit.signal).then((got) => {
        const body = got.status === 200 ? got.body : null
        agents = (body?.found ?? agents).map((row) => ({
          ...row,
          key: `${row.task}:${row.n}`,
          name: row.task,
          group: 'Said',
          looked: typed,
        }))
        now = !body || /unread|busy/.test(body.why) ? 'failed' : body.behind > 0 ? 'more' : 'done'
        tell()
      })
    }
    look()
    const inner = search(typed, (next) => {
      said = next
      tell()
    })
    return {
      more() {
        if (now === 'failed' || now === 'more') look()
        inner.more()
      },
      stop: () => quit.abort(inner.stop()),
    }
  }
}
