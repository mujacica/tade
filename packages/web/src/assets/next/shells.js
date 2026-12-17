// A terminal on the Desk, without the page: the lines it holds, what was typed
// and has not gone yet, what a key sends, and where the machine is asked.

import { bytesOf } from '../full-keys.js'
import { unheard } from '../trouble.js'

/** The most one act may type (`TYPE_BOUND`): more is sent as several. */
export const TYPE_MOST = 16_384
/** How many lines are held while the newest are looked at. */
export const KEEP = 1_200

/** The size a terminal may be (`shells.ts`). */
const COLS = [20, 500]
const ROWS = [4, 200]
const within = (n, [least, most]) => Math.max(least, Math.min(most, Math.floor(n)))

/** How many cells fit in a box of so many pixels. */
export const sizeIn = (width, height, cell) => ({
  cols: within(width / cell.width, COLS),
  rows: within(height / cell.height, ROWS),
})

const named = ({ id, since }) => `id=${encodeURIComponent(id)}&since=${since}`
/** Where one is followed, from where this page got to. */
export const streamPathOf = (one, from = '') =>
  `/api/shell/stream?${named(one)}${from === '' ? '' : `&from=${encodeURIComponent(from)}`}`
export const linesPathOf = (one, before) => `/api/shell/lines?${named(one)}&before=${before}`

/** How one is written in the address. */
export const shellAt = (one) => `${one.id}@${one.since}`
/** The one an address names, or null. */
export function shellOfAt(at) {
  const said = /^(.+)@(\d{1,16})$/.exec(at ?? '')
  return said === null ? null : { id: said[1], since: Number(said[2]) }
}

/**
 * The ones of a place: a project's own, or those beside one task, that task's
 * agent's own screen first. A project's own list has no agent's in it.
 */
export const shellsIn = (shells, project, task) =>
  shells
    .filter((one) => one.project === project && one.task === task)
    .sort((a, b) => Number(b.agent === true) - Number(a.agent === true))

/** What a tab calls one: an agent's own lane is its Screen. */
export const shellNamed = (one) => (one.agent === true ? 'Screen' : one.name)

/**
 * The lines a page holds, in one piece with no hole in it. Each frame is only
 * what changed, and what was above the screen never changes: so a line that
 * was on the screen when the page last looked, and is not in the next frame,
 * may have changed unseen, and is let go of.
 */
export function heldLines() {
  let first = 0
  let lines = []
  let frame = null
  let start = false

  return {
    /** Take a frame, and answer which lines have to be drawn again: all of them, or these. */
    took(next) {
      const settled = frame === null ? 0 : frame.all - frame.rows
      const anew = frame === null || next.reset || next.top > first + lines.length
      if (anew) {
        first = next.top
        lines = []
        start = false
      } else if (next.top > settled) {
        // Not whole above it any more.
        lines = lines.slice(Math.max(0, next.top - first))
        first = Math.max(first, next.top)
      }
      const touched = new Set()
      for (const [at, text] of next.lines) {
        if (at < first) continue
        lines[at - first] = text
        touched.add(at)
      }
      lines.length = Math.max(0, next.all - first)
      // A line that never came is an empty one.
      for (let n = 0; n < lines.length; n++) lines[n] ??= ''
      frame = next
      return { anew, touched }
    },
    /** The frame asked for is another reading's: nothing of it is kept. */
    forget() {
      first = 0
      lines = []
      frame = null
      start = false
    },
    /**
     * Lines further back, put before what is held, where their end meets it.
     * Answers how many were added, or null where they do not meet.
     */
    back(page) {
      const own = first - page.from
      if (own < 0) return null
      if (own === 0) {
        start = true
        return 0
      }
      const over = page.lines.slice(own)
      if (over.some((text, n) => n < lines.length && text !== lines[n])) return null
      lines = [...page.lines.slice(0, own), ...lines]
      first = page.from
      return own
    },
    /** Let go of the oldest ones, while nobody reads them. Answers how many. */
    trim() {
      const over = lines.length - KEEP
      if (over <= 0) return 0
      lines = lines.slice(over)
      first += over
      start = false
      return over
    },
    first: () => first,
    lines: () => lines,
    frame: () => frame,
    /** Whether there is something further back to ask for. */
    more: () => frame !== null && !frame.own && first > 0 && !start,
  }
}

/** How long before a stream that ended for good is asked for again. */
const BACK_MS = [1_000, 2_000, 5_000, 10_000]

/**
 * One terminal followed: what changed, then what changed since, from where
 * this page got to whatever happened in between.
 *
 * `opts`: `one`, `took(frame)`, `over(why, said)`, `lost(is)`, and for the tests
 * `source(path)`, `later(does, ms)`, `unlater(timer)`. `ended()` is asked before
 * a stream that is over for good is opened again: a session may have ended.
 */
export function followOf(opts) {
  const makes = opts.source ?? ((path) => new EventSource(path))
  const later = opts.later ?? ((does, ms) => setTimeout(does, ms))
  const unlater = opts.unlater ?? ((timer) => clearTimeout(timer))
  let source = null
  let timer = null
  let from = ''
  let tries = 0
  let closed = false

  function again() {
    source?.close()
    source = null
    if (closed) return
    opts.lost(true)
    timer = later(
      async () => {
        await opts.ended?.()
        if (!closed) open()
      },
      BACK_MS[Math.min(tries, BACK_MS.length - 1)],
    )
    tries += 1
  }

  function open() {
    const mine = makes(streamPathOf(opts.one, from))
    source = mine
    mine.addEventListener('shell', (event) => {
      if (source !== mine) return
      let frame = null
      try {
        frame = JSON.parse(event.data)
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err
        // Half a frame: the whole is asked for.
        from = ''
        again()
        return
      }
      from = `${frame.record}:${frame.rev}`
      tries = 0
      opts.lost(false)
      opts.took(frame)
    })
    mine.addEventListener('over', (event) => {
      if (source !== mine) return
      let said = { why: 'unread', said: '' }
      try {
        said = JSON.parse(event.data)
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err
        // Said without words.
      }
      mine.close()
      source = null
      opts.over(said.why, said.said)
      // What could not be read may be in a while; what is closed stays closed.
      if (said.why === 'unread') again()
    })
    for (const kind of ['notice', 'revoked']) {
      mine.addEventListener(kind, () => {
        if (source === mine) again()
      })
    }
    mine.addEventListener('too_many', () => {
      if (source !== mine) return
      mine.close()
      source = null
      opts.over('too_many', 'This device has too many terminals open. Close one of its pages.')
    })
    mine.addEventListener('error', () => {
      if (source !== mine) return
      // The browser carries on by itself from the last frame, unless it was ended for good.
      if (mine.readyState === 2) again()
      else opts.lost(true)
    })
  }

  open()
  return {
    close() {
      closed = true
      unlater(timer)
      source?.close()
      source = null
    },
  }
}

/** What a refusal of a press on a terminal says, where the machine's own words are not enough. */
const WHY = {
  gone: 'That terminal was closed, or opened again since.',
  unsure: 'Not known whether it was done. Look before you do it again.',
}

/** How long before what was not answered is sent again, and how often. */
export const AGAIN_MS = [400, 1_000, 2_000, 4_000, 8_000]

/**
 * What was typed, sent one act at a time and in order. An act nobody answered
 * is sent again as it was, with the same key, so it is done once; one that was
 * refused stops everything after it, because what was typed next was typed for
 * a screen that never came.
 *
 * `opts`: `ask`, `keyOf`, `one()` the terminal, `sentence(answer)`, `said(words)`
 * (`''` when all is well), and for the tests `later(does, ms)`.
 */
export function typingOf(opts) {
  const later = opts.later ?? ((does, ms) => setTimeout(does, ms))
  let waits = []
  let going = false
  /** Counts up when everything waiting is thrown away. */
  let era = 0

  async function send(act) {
    const body = { key: opts.keyOf(), act }
    for (let tries = 0; ; tries++) {
      const answer = await opts.ask('POST', '/api/shell/act', body)
      // Nobody answered, or the machine is still doing it, or is too busy.
      const maybe = answer.status === 0 || answer.status === 429 || answer.status === 503
      if (!maybe || tries >= AGAIN_MS.length) return answer
      opts.said('The machine is not answering. Trying again…')
      await new Promise((done) => later(done, AGAIN_MS[tries]))
    }
  }

  async function run() {
    if (going) return
    going = true
    const mine = era
    while (waits.length > 0 && mine === era) {
      const next = waits.shift()
      const answer = await send({ do: 'type', ...next.to, data: next.data, pasted: next.pasted })
      if (mine !== era) break
      if (answer.status === 200) {
        opts.said('')
        continue
      }
      const left = waits.reduce((sum, one) => sum + [...one.data].length, 0)
      const unsure = answer.body?.error === 'unsure' || unheard(answer)
      const lost = unsure ? left : left + [...next.data].length
      waits = []
      const why = unsure ? WHY.unsure : refusalSaid(answer, opts.sentence)
      opts.said(`${why}${lostSaid(lost)}`)
    }
    // Thrown away meanwhile: what is typed now has a run of its own.
    if (mine !== era) return
    going = false
    if (waits.length > 0) void run()
  }

  return {
    type(data, pasted = false) {
      if (data === '') return
      const to = opts.one()
      for (const part of partsOf(data)) {
        const last = waits.at(-1)
        const joins =
          last !== undefined &&
          !pasted &&
          !last.pasted &&
          last.data.length + part.length <= TYPE_MOST
        if (joins) last.data += part
        else waits.push({ to, data: part, pasted })
      }
      void run()
    },
    /** Another terminal, or none: nothing still waiting is typed. */
    clear() {
      era += 1
      waits = []
      going = false
    },
    waiting: () => going || waits.length > 0,
    send,
  }
}

const lostSaid = (n) =>
  n === 0 ? '' : n === 1 ? ' 1 character was not typed.' : ` ${n} characters were not typed.`

export const refusalSaid = (answer, sentence) => WHY[answer.body?.error] ?? sentence(answer)

/** Words in pieces one act may carry, never through the middle of a character. */
function partsOf(data) {
  if (data.length <= TYPE_MOST) return [data]
  const parts = []
  let part = ''
  for (const char of data) {
    if (part.length + char.length > TYPE_MOST) {
      parts.push(part)
      part = ''
    }
    part += char
  }
  return [...parts, part]
}

/** The keys a phone's keyboard does not have: the first row, and the rest behind a press. */
export const KEYS = [
  { label: 'esc', name: 'Esc key', key: 'Escape' },
  { label: 'tab', name: 'Tab key', key: 'Tab' },
  { label: 'ctrl', name: 'Ctrl, held for the next key', holds: true },
  { label: '←', name: 'Left', key: 'ArrowLeft' },
  { label: '↑', name: 'Up', key: 'ArrowUp' },
  { label: '↓', name: 'Down', key: 'ArrowDown' },
  { label: '→', name: 'Right', key: 'ArrowRight' },
  { label: '^C', name: 'C with ctrl: stop it', key: 'c', ctrl: true },
  { label: '^D', name: 'D with ctrl: end of input', key: 'd', ctrl: true },
  { label: '^Z', name: 'Z with ctrl: pause it', key: 'z', ctrl: true },
  { label: '^R', name: 'R with ctrl: find an earlier line', key: 'r', ctrl: true },
]
export const MORE_KEYS = [
  { label: '^L', name: 'L with ctrl: clear the screen', key: 'l', ctrl: true },
  { label: 'home', name: 'Home key', key: 'Home' },
  { label: 'end', name: 'End key', key: 'End' },
  { label: 'pgup', name: 'PgUp, page up', key: 'PageUp' },
  { label: 'pgdn', name: 'PgDn, page down', key: 'PageDown' },
  { label: '⇧tab', name: 'Tab with shift', key: 'Tab', shift: true },
]

/** What one of those keys types. */
export const bytesFor = (one) => bytesOf(one.key, { ctrl: one.ctrl, shift: one.shift })

/**
 * What the machine's own keyboard types, or null for what the field types
 * itself. Ctrl and `]` is the way out of a terminal, as it is in the window.
 */
export function pressed(event) {
  if (event.ctrlKey && event.key === ']') return { leave: true }
  // Copying and pasting are the browser's own.
  if (event.ctrlKey && event.shiftKey && /^[cv]$/i.test(event.key)) return null
  const bytes = bytesOf(event.key, {
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    meta: event.metaKey,
  })
  return bytes === null ? null : { bytes }
}

/** One letter with ctrl held for it, or the letter where ctrl does nothing to it. */
export const heldBytes = (letter) => bytesOf(letter, { ctrl: true }) ?? letter
