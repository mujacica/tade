// Looking for something in an agent's whole conversation: a line over it, what
// was found under that, newest first, and the one being looked at put on the
// screen. The machine looks (`work-find.ts`), a bounded piece at a time.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { shortClockOf } from '../figures.js'
import { button } from './make.js'
import { dateSaid } from './over.js'
import { briefSaid, callSaid } from './talk-items.js'

/** How many are found before it waits to be asked for more. */
const PAGE = 20
/** How long after a letter it starts looking. */
const TYPED_MS = 250
/** How often a machine reading too much already is asked again, and how many times. */
const BUSY_MS = 1_000
const BUSY_TRIES = 5

const KINDS = {
  sent: 'Told',
  reply: 'Reply',
  thought: 'Thought',
  call: 'Step',
  result: 'Came of a step',
  progress: 'Step',
  helper: 'Helper',
  todo: 'To do',
  question: 'Asked',
  answered: 'Answer',
  turn: 'Turn',
  note: 'Note',
}

/** What one that was found is, in a word or two. */
export function kindSaid(one) {
  if (one.kind === 'call' && one.tool) return callSaid(one.tool, 'ok')
  return KINDS[one.kind] ?? 'Found'
}

/** How far the looking got, in words. */
export function farSaid({ found, going, done, failed, to }, now) {
  if (failed) return 'The machine could not look just now.'
  const back = to === null ? '' : ` back to ${dateSaid(to, now)}`
  if (going) return `Looking${back}…`
  if (!done) return `Looked${back}. There is more.`
  return found === 0 ? 'Not in this conversation.' : 'That is all of them.'
}

/**
 * One search through a feed. `heard({ found, going, done, failed, to })` as it
 * goes; nothing more is asked for once it has stopped.
 */
export function searchOf(
  feed,
  words,
  heard,
  wait = (ms) => new Promise((done) => setTimeout(done, ms)),
) {
  const quit = new AbortController()
  const found = []
  let from = null
  let record = null
  const state = { going: false, done: false, failed: false, to: null }
  const tell = () => {
    if (!quit.signal.aborted) heard({ found, ...state })
  }
  async function one() {
    for (let tries = 0; ; tries += 1) {
      const got = await feed.find(words, from, quit.signal)
      if (got.why !== 'busy' || tries === BUSY_TRIES || quit.signal.aborted) return got
      await wait(BUSY_MS)
    }
  }
  async function more() {
    if (state.going || state.done || quit.signal.aborted) return
    state.going = true
    state.failed = false
    tell()
    const enough = found.length + PAGE
    while (found.length < enough && !state.done && !state.failed) {
      const got = await one()
      if (quit.signal.aborted) return
      if (
        (got.why !== null && got.why !== 'none') ||
        got.reset === true ||
        (record !== null && got.record !== record)
      ) {
        state.failed = true
      } else {
        record = got.record
        found.push(...got.found)
        from = got.next
        state.to = got.to ?? state.to
        state.done = from === null
        tell()
      }
    }
    state.going = false
    tell()
  }
  void more()
  return { more, stop: () => quit.abort() }
}

/** The bar. `on`: `feed()`, `go(n)` which answers whether it is on the screen, `closed()`, `now()`. */
export function findBarOf(on) {
  const node = el('section', {
    class: 'wfind',
    attrs: { 'aria-label': 'Search this conversation' },
  })
  node.hidden = true
  const line = el('form', { class: 'wfind-line' })
  const input = el('input', {
    class: 'find-in',
    attrs: {
      type: 'text',
      'aria-label': 'Search this conversation',
      placeholder: 'Search this conversation',
      autocomplete: 'off',
      enterkeyhint: 'search',
    },
  })
  const count = el('span', { class: 'quiet wfind-count', attrs: { role: 'status' } })
  const older = button('', {
    kind: 'bare',
    icon: 'chevron',
    label: 'The one before',
    does: () => step(1),
  })
  older.classList.add('is-up')
  const newer = button('', {
    kind: 'bare',
    icon: 'chevron',
    label: 'The one after',
    does: () => step(-1),
  })
  const close = button('', {
    kind: 'bare',
    icon: 'close',
    label: 'Close the search',
    does: () => shut(),
  })
  into(line, input, count, older, newer, close)
  const found = el('div', {
    class: 'wfound scrolls',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What was found' },
  })
  const list = el('div')
  const far = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const more = button('Look further back', { does: () => search?.more() })
  into(found, list, into(el('div', { class: 'wfound-foot' }), far, more))
  into(node, line, found)

  let search = null
  let timer = null
  let words = ''
  let state = { found: [], going: false, done: false, failed: false, to: null }
  let at = -1
  let listed = true
  let trouble = ''

  function look() {
    search?.stop()
    search = null
    words = input.value.trim()
    at = -1
    listed = true
    trouble = ''
    state = { found: [], going: false, done: false, failed: false, to: null }
    if (words !== '')
      search = searchOf(on.feed(), words, (heard) => {
        state = heard
        draw()
      })
    draw()
  }

  async function open(next) {
    const one = state.found[next]
    if (one === undefined) return
    at = next
    listed = false
    trouble = 'Opening it…'
    draw()
    const mine = search
    const ok = await on.go(one.n)
    if (mine !== search || at !== next) return
    trouble = ok ? '' : 'That part could not be read. Press it again.'
    listed = !ok
    draw()
  }

  function step(by) {
    const next = at + by
    if (next < 0) return
    if (next < state.found.length) void open(next)
    else void search?.more()
  }

  function draw() {
    const many = state.found.length
    const some = `${many}${state.done || many === 0 ? '' : '+'}`
    textIn(
      count,
      words === ''
        ? ''
        : at < 0
          ? many === 0 && state.going
            ? ''
            : `${some} found`
          : `${at + 1} of ${some}`,
    )
    older.disabled = many === 0 || (at === many - 1 && state.done)
    newer.disabled = at <= 0
    found.hidden = words === '' || (!listed && trouble === '')
    textIn(far, trouble !== '' ? trouble : farSaid({ ...state, found: many }, on.now()))
    more.hidden = state.going || state.done || trouble !== ''
    keyed(
      list,
      state.found.map((one, place) => ({ ...one, key: `${one.n}`, place })),
      (one) => one.key,
      () => {
        const press = el('button', { class: 'whit', attrs: { type: 'button' } })
        press.addEventListener('click', () => void open(press.tadePlace))
        return into(press, el('b'), el('span', { class: 'when' }), el('span', { class: 's' }))
      },
      (press, one) => {
        press.tadePlace = one.place
        classOn(press, 'is-at', one.place === at)
        const [kind, when, said] = press.children
        textIn(kind, kindSaid(one))
        textIn(
          when,
          one.at === null ? '' : `${dateSaid(one.at, on.now())}, ${shortClockOf(one.at)}`,
        )
        textIn(said, one.kind === 'call' ? briefSaid(one.said) : one.said)
      },
    )
  }

  function shut() {
    if (node.hidden) return
    node.hidden = true
    search?.stop()
    search = null
    clearTimeout(timer)
    on.closed()
  }

  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(look, TYPED_MS)
  })
  line.addEventListener('submit', (event) => {
    event.preventDefault()
    clearTimeout(timer)
    if (input.value.trim() !== words) look()
    else step(1)
  })
  node.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    shut()
  })
  count.addEventListener('click', () => {
    listed = !listed
    draw()
  })

  return {
    node,
    open(words) {
      node.hidden = false
      if (typeof words === 'string') input.value = words
      draw()
      input.focus()
      input.select()
      // What was looked for before is looked for again: more was said since.
      if (input.value.trim() !== '') look()
    },
    close: shut,
    isOpen: () => !node.hidden,
    /** Another agent: nothing of the last one's is left. */
    reset() {
      shut()
      input.value = ''
      words = ''
      state = { found: [], going: false, done: false, failed: false, to: null }
      draw()
    },
  }
}
