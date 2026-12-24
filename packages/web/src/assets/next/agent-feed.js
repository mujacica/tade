// One agent's events, asked for and followed while somebody looks at them:
// the newest page, then what comes after it as it is written, pages further
// back as they are read, and a place somebody goes to.
//
// An agent here is followed by a stream that carries on from a number
// (`work-follow.ts`). An agent on another machine, and a helper, is asked again
// every so often from that number, so nothing is lost or doubled either way.
// Nothing is asked for while nobody looks.

import { heldOf, PASSES } from './agent-held.js'

/** How often what comes after is asked for, where there is no stream. */
export const POLL_MS = 2_500
/** How many events a page has, and a place somebody goes to on each side of it. */
export const PAGE = 100
const AROUND = 60
/** How long before what failed is asked for again, the first time and at most. */
const AGAIN_MS = 1_000
const AGAIN_MOST = 20_000

/** Where an agent's events are asked for: this machine's, the only one a page reads. */
export function workPath(id) {
  const task = id.split('/').map(encodeURIComponent).join('/')
  return `/api/agent/${task}/work`
}

/**
 * `opts`: `ask`, `path`, `thread` for a helper's, `streams` whether it is
 * followed by a stream, `changed()`, `ended()` where this session is over, and
 * for the tests `source(path)`, `later(does, ms)` and `unlater(timer)`.
 */
export function feedOf(opts) {
  const held = heldOf()
  const later = opts.later ?? ((does, ms) => setTimeout(does, ms))
  const unlater = opts.unlater ?? ((timer) => clearTimeout(timer))
  const makes = opts.source ?? ((path) => new EventSource(path))
  /** What long texts have past what came with their event, by `number:text`. */
  const rests = new Map()
  let meta = { can: {}, harness: null, threads: [] }
  let on = false
  let read = false
  let why = null
  let source = null
  let timer = null
  let tries = 0
  let going = null
  /** Counts up when everything held is thrown away, so a late answer changes nothing. */
  let era = 0

  const query = (parts) => {
    const out = new URLSearchParams()
    if (opts.thread) out.set('thread', opts.thread)
    for (const [name, value] of Object.entries(parts))
      if (value !== null && value !== undefined) out.set(name, `${value}`)
    const said = out.toString()
    return said === '' ? '' : `?${said}`
  }
  const ask = async (parts, at = '') => {
    const got = await opts.ask('GET', `${opts.path}${at}${query(parts)}`)
    if (got.status !== 200 || got.body === null) return { why: 'silent' }
    return got.body
  }

  function stop() {
    unlater(timer)
    timer = null
    source?.close()
    source = null
  }

  /** Ask again in a while: longer each time, so a machine that is down is not hammered. */
  function again(does, reason = null) {
    stop()
    if (reason !== null) why = reason
    opts.changed()
    if (!on) return
    timer = later(does, Math.min(AGAIN_MOST, AGAIN_MS * 2 ** tries))
    tries += 1
  }

  /** The newest page, and what comes after it from then on. */
  async function start() {
    stop()
    const mine = era
    const page = await ask({ limit: PAGE })
    if (mine !== era || !on) return
    if (page.why !== null && page.why !== undefined) {
      if (PASSES.includes(page.why)) return again(start, page.why)
      // Nothing to read, and asking often changes nothing: an agent may start, so now and then.
      // Another machine says why in a sentence of its own (`said`): an older server's, say.
      meta = {
        ...meta,
        can: page.can ?? {},
        harness: page.harness ?? null,
        said: page.said ?? null,
      }
      why = page.why
      read = true
      timer = later(start, AGAIN_MOST)
      opts.changed()
      return
    }
    held.start(page)
    rests.clear()
    meta = { can: page.can ?? {}, harness: page.harness ?? null, threads: page.threads ?? [] }
    read = true
    why = null
    tries = 0
    opts.changed()
    follow()
  }

  function reset() {
    // What is here stays on the page until what takes its place has come.
    era += 1
    read = false
    void start()
  }

  function follow() {
    stop()
    // Further back than its end, what comes is read as somebody gets there.
    if (!on || held.more()) return
    if (opts.streams) stream()
    else timer = later(poll, POLL_MS)
  }

  async function poll() {
    const mine = era
    const page = await ask({ record: held.record() || null, after: held.next(), limit: 500 })
    if (mine !== era || !on) return
    if (page.why !== null && page.why !== undefined) return again(poll, page.why)
    if (!held.after(page)) return reset()
    why = null
    tries = 0
    if (page.events.length > 0) opts.changed()
    timer = later(poll, held.more() ? 0 : POLL_MS)
  }

  function stream() {
    const mine = makes(`${opts.path}/stream${query({ record: held.record(), after: held.next() })}`)
    source = mine
    const took = (event, does) => {
      if (source !== mine) return
      let frame = null
      try {
        frame = JSON.parse(event.data)
      } catch (bad) {
        if (!(bad instanceof SyntaxError)) throw bad
        // A frame that is not one: asked again from the last that was.
        return again(follow, 'unread')
      }
      does(frame)
    }
    mine.addEventListener('open', () => {
      if (source !== mine) return
      tries = 0
      if (why !== null) {
        why = null
        opts.changed()
      }
    })
    mine.addEventListener('work', (event) =>
      took(event, (frame) => {
        if (!held.after(frame)) return reset()
        why = null
        opts.changed()
      }),
    )
    // The number was not of this record any more: there is another one.
    mine.addEventListener('start', (event) =>
      took(event, (frame) => {
        if (frame.why === 'reset' || (held.record() !== '' && frame.record !== held.record()))
          reset()
      }),
    )
    mine.addEventListener('unread', (event) => took(event, (frame) => again(follow, frame.why)))
    mine.addEventListener('revoked', () => {
      stop()
      opts.ended?.()
    })
    for (const kind of ['notice', 'too_many'])
      mine.addEventListener(kind, () => {
        if (source === mine) again(follow, 'silent')
      })
    mine.addEventListener('error', () => {
      // One that was only lost opens itself again; this says where it got to.
      if (source === mine) again(follow, 'silent')
    })
  }

  /** One page at a time, whichever way. */
  async function reading(does) {
    if (going !== null) return going
    going = does()
    const ok = await going
    going = null
    opts.changed()
    return ok
  }

  async function back() {
    const before = held.earlier()
    if (before === null) return true
    const mine = era
    const page = await ask({ record: held.record(), before, limit: PAGE })
    if (mine !== era) return true
    if (page.why !== null && page.why !== undefined) return false
    if (!held.before(page)) reset()
    return true
  }

  async function forth() {
    const mine = era
    const page = await ask({ record: held.record(), after: held.next(), limit: PAGE })
    if (mine !== era) return true
    if (page.why !== null && page.why !== undefined) return false
    if (!held.after(page)) reset()
    else if (!held.more()) follow()
    return true
  }

  /** The stretch around one event, in place of what is here. */
  async function around(n) {
    const of = held.record()
    const [older, newer] = await Promise.all([
      ask({ record: of, before: n + 1, limit: AROUND }),
      ask({ record: of, after: n, limit: AROUND }),
    ])
    const bad = (page) => (page.why !== null && page.why !== undefined) || page.reset === true
    if (bad(older) || bad(newer) || held.record() !== of) return false
    stop()
    era += 1
    rests.clear()
    held.start({ ...older, next: n, more: true })
    held.after(newer)
    follow()
    return held.has(n)
  }

  return {
    held,
    /** Look at it, or stop looking. */
    look(now) {
      if (on === now) return
      on = now
      if (!on) return stop()
      tries = 0
      if (read && why === null && held.record() !== null) follow()
      else void start()
    },
    /** Asked again now: a press to try again, the page looked at again. */
    now() {
      if (!on) return
      tries = 0
      if (read && held.record() !== null && (why === null || PASSES.includes(why))) follow()
      else void start()
    },
    /** Read further back. False where it could not be read. */
    back: () => reading(back),
    /** Read on, where this is further back than the end. False where it could not be. */
    forth: () => reading(forth),
    /** Put one event among what is held. */
    async go(n) {
      if (held.has(n)) return true
      const ok = await around(n)
      opts.changed()
      return ok
    },
    /** Back to its end, from a place further back. */
    newest() {
      if (held.more()) reset()
    },
    read: () => read,
    /** Whether what was read is of one record and place: it counts up when that changes. */
    era: () => era,
    why: () => why,
    meta: () => meta,
    /** What is here of one long text, and how much is not: `{ words, more, busy, failed }`. */
    whole(text) {
      const rest = rests.get(`${text.n}:${text.text}`)
      if (rest === undefined)
        return { words: text.words, more: text.more, busy: false, failed: false }
      return { ...rest, words: text.words + rest.words }
    },
    /** The next piece of one long text. */
    async rest(text) {
      const key = `${text.n}:${text.text}`
      const was = rests.get(key) ?? { words: '', more: text.more, busy: false, failed: false }
      if (was.busy || was.more === 0) return
      rests.set(key, { ...was, busy: true, failed: false })
      opts.changed()
      const mine = era
      const from = text.words.length + was.words.length
      const got = await ask({ record: held.record(), text: text.text, from }, `/at/${text.n}`)
      if (mine !== era) return
      const ok = got.why === null && typeof got.words === 'string'
      rests.set(
        key,
        ok
          ? { words: was.words + got.words, more: got.more, busy: false, failed: false }
          : { ...was, busy: false, failed: true },
      )
      opts.changed()
    },
    /** One piece of a search through all of it, newest first. */
    async find(words, from, signal) {
      const parts = { q: words, record: held.record() || null, before: from }
      const got = await opts.ask('GET', `${opts.path}/find${query(parts)}`, undefined, signal)
      return got.status === 200 && got.body !== null ? got.body : { why: 'silent' }
    },
  }
}
