// The orchestrator and its agents as a small graph over its conversation, always there: it at the
// top, a circle for each agent under it, and under an agent whatever came from it (`team.js`'s
// `graphOf`, which lays it out). A dot goes along a line when something was sent, never when it was
// read: nothing records that. Nobody at work leaves it one line, and many scroll inside it.
//
// A circle pressed opens that agent's own box here: the same draft as on its page and the same way
// of sending (`boxFor`, pane.js), with what it said when it finished over it.

import { el, into, keyed, placeholderOn, textIn } from '../dom.js'
import { standing } from './acts.js'
import { menuTrigger } from './agent-row-actions.js'
import { button, markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'
import {
  boxSaid,
  countsSaid,
  flightsIn,
  graphOf,
  headMarks,
  isActive,
  lineSaid,
  momentOf,
} from './team.js'

/** The room it is laid out in before the browser has measured any. */
const ROOM = 360
/** How fast a dot goes, in pixels a second, and the least and the most it takes. */
const PACE = 260
const DOT_MS = [500, 1_400]

const mediaIs = (query) => globalThis.matchMedia?.(query).matches === true

/** `talk` is the page's conversations (`talksIn`); `pane` has each agent's box and its menu. */
export function graphOn(ctx, talk, pane) {
  const node = el('section', { class: 'tg', attrs: { 'aria-label': 'Agents' } })
  node.hidden = true
  const root = el('div', { class: 'tg-root' })
  const start = el('span', { class: 'tg-start' })
  const marks = el('span', { class: 'tg-marks', attrs: { 'aria-hidden': 'true' } })
  const resting = button('', {
    kind: 'quiet tg-rest',
    does: () => {
      unfolded = !unfolded
      ctx.paint()
    },
  })
  const tile = el('span', { class: 'team-tile', attrs: { 'aria-hidden': 'true' } })
  const about = el('span', { class: 'tg-about' })
  const name = el('b')
  const now = el('span', { class: 'tg-now' })
  const counts = el('span', { class: 'sr-only' })
  into(root, into(start, marks, resting), tile, into(about, name, now, counts))
  const body = el('div', { class: 'scroll tg-body' })
  const canvas = el('div', { class: 'tg-canvas' })
  const lines = el('div', { class: 'tg-lines', attrs: { 'aria-hidden': 'true' } })
  const list = el('ul', { class: 'tg-list' })
  into(body, into(canvas, lines, list))
  into(node, root, body)

  /** Every agent's box, as its own page keeps and sends it: read when the first one is opened. */
  let boxes = null
  /** The agent whose box is open, by its key, and the box. */
  let open = null
  let box = null
  /** Whether agents that only rest are drawn, where nobody is at work. */
  let unfolded = false
  let front = null
  let was = null
  let view = null
  let laid = graphOf([], ROOM)
  let size = ''

  // Its width is its own to hear of: a window dragged, or a panel at a side made wider.
  let wide = 0
  if (globalThis.ResizeObserver !== undefined)
    new ResizeObserver(() => {
      if (view === null || canvas.clientWidth === 0 || canvas.clientWidth === wide) return
      drawn()
    }).observe(canvas)

  // ── one agent ───────────────────────────────────────────────────────────────

  function cellNode() {
    const item = el('li', { class: 'tg-agent' })
    const press = el('button', { class: 'tg-press', attrs: { type: 'button' } })
    into(
      press,
      into(el('span', { class: 'tg-circle' }), markOf('idle')),
      el('span', { class: 'tg-name' }),
    )
    press.addEventListener(
      'click',
      () => void opens(open === item.tadeRow.key ? null : item.tadeRow),
    )
    return into(item, press)
  }

  function cellIn(item, { row, x, y }) {
    item.tadeRow = row
    const press = item.firstChild
    const { mark, state } = boxSaid(row)
    markIn(press.firstChild.firstChild, mark)
    textIn(press.lastChild, row.name)
    const klass = `tg-agent is-${mark}${open === row.key ? ' is-open' : ''}`
    if (item.className !== klass) item.className = klass
    item.style.left = `${Math.round(x - laid.wide / 2)}px`
    item.style.top = `${Math.round(y)}px`
    item.style.width = `${laid.wide}px`
    const said = `${row.name}: ${lineSaid(row)}`
    if (press.title !== said) press.title = said
    press.setAttribute('aria-label', `Message ${row.name}, ${state || lineSaid(row)}`)
    press.setAttribute('aria-expanded', open === row.key ? 'true' : 'false')
  }

  async function opens(row) {
    if (row !== null && boxes === null) {
      boxes = await pane.boxFor()
      if (boxes === null) return
    }
    const from = open
    open = row?.key ?? null
    drawn()
    if (row !== null) {
      // On a phone the keys would cover what it said, so the box waits to be pressed there.
      if (mediaIs('(pointer: fine)')) box?.focus()
    } else pressOf(from)?.focus()
  }
  const pressOf = (key) =>
    [...list.children].find((one) => one.getAttribute('data-key') === key)?.firstChild

  /** The box of one agent. Made anew for each, so what came of a message stays on whose it was. */
  function boxOf(row) {
    let of = row
    const form = el('form', { class: 'tg-say' })
    const head = el('div', { class: 'tg-head' })
    const title = el('b')
    const state = el('span', { class: 'tg-state' })
    const link = el('a', { class: 'tg-link', text: 'Open' })
    const menu = menuTrigger(button('', { kind: 'bare', icon: 'more' }), (from, edge) =>
      pane.rowMenu(of, link.getAttribute('href'), from, edge),
    )
    const close = button('', {
      kind: 'bare',
      icon: 'close',
      label: 'Close',
      does: () => void opens(null),
    })
    into(head, title, state, link, menu, close)
    const words = el('p', { class: 'tg-words', attrs: { tabindex: '0' } })
    const input = el('textarea', { attrs: { rows: '1', enterkeyhint: 'send' } })
    const send = button('Send', { kind: 'main' })
    send.setAttribute('type', 'submit')
    const field = into(el('div', { class: 'tg-field' }), input, send)
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    into(form, head, words, field, came)
    const placeholder = placeholderOn(input)

    const fits = () => {
      input.style.height = ''
      if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 120)}px`
    }
    const say = async () => {
      const typed = input.value
      const can = boxes.goes(typed)
      if (can.said !== '') {
        textIn(came, can.said)
        came.hidden = false
      }
      if (!can.goes || send.disabled) return
      send.disabled = true
      const through = boxes.asleep(of) !== null
      const got = await boxes.say(of, typed, came)
      send.disabled = false
      if (!got.ok) return
      if (input.value === typed) input.value = ''
      fits()
      // Handed to Tade, nothing went to the agent yet.
      if (!through) fly([{ from: 'tade', to: of.key, tone: 'you' }])
      ctx.paint()
    }
    input.addEventListener('input', () => {
      boxes.keep(of.key, input.value)
      fits()
    })
    input.addEventListener('keydown', (event) => {
      // As its own box: Enter sends where there is a shift to hold.
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
      if (!mediaIs('(pointer: fine)')) return
      event.preventDefault()
      void say()
    })
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      void opens(null)
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void say()
    })
    return {
      node: form,
      key: row.key,
      focus: () => (field.hidden ? link : input).focus(),
      update(next) {
        of = next
        const is = boxSaid(of)
        textIn(title, of.name)
        textIn(state, is.state)
        state.className = `tg-state is-${is.mark}`
        const href = pathOf({ ...HOME, task: of.id })
        if (link.getAttribute('href') !== href) link.setAttribute('href', href)
        link.setAttribute('aria-label', `Open ${of.name}`)
        menu.setAttribute('aria-label', `More about ${of.name}`)
        const ended = of.group === 'done' || of.group === 'review' ? of.task.finishSaid : null
        const said = ended ? `${ended.words}${ended.more ? '…' : ''}` : is.what
        textIn(words, said)
        words.hidden = said === ''
        const can = standing(of, 'steer', ctx.session())
        const tade = boxes.asleep(of) !== null
        field.hidden = can.kind !== 'yes' && !tade
        if (field.hidden && can.why !== '') {
          textIn(came, `You cannot message it from here: ${can.why}.`)
          came.hidden = false
        }
        const asks = `${of.group === 'need' ? 'Answer' : 'Message'} ${of.name}${tade ? ' through Tade' : ''}`
        if (input.getAttribute('aria-label') !== asks) input.setAttribute('aria-label', asks)
        placeholder(asks, of.group === 'need' ? 'Answer' : 'Message')
        // The words its own page's box holds too, but never over what is being typed.
        const draft = boxes.words(of.key)
        if (input.value !== draft && document.activeElement !== input) {
          input.value = draft
          fits()
        }
      },
    }
  }

  // ── what goes along the lines ───────────────────────────────────────────────

  function fly(flights) {
    // Nothing moves for somebody who asked for that: each circle still says its state.
    if (mediaIs('(prefers-reduced-motion: reduce)') || body.clientHeight === 0) return
    for (const [n, { from, to, tone }] of flights.entries()) {
      const down = laid.ways.get(from === 'tade' ? to : from)
      if (down === undefined) continue
      const way = from === 'tade' ? down : [...down].reverse()
      const dot = el('i', { class: `tg-dot is-${tone}`, attrs: { 'aria-hidden': 'true' } })
      if (typeof dot.animate !== 'function') return
      const steps = way.slice(1).map(([x, y], i) => Math.hypot(x - way[i][0], y - way[i][1]))
      const long = steps.reduce((sum, one) => sum + one, 0)
      if (long === 0) continue
      let gone = 0
      const frames = way.map(([x, y], i) => {
        gone += i === 0 ? 0 : steps[i - 1]
        return { transform: `translate(${x}px, ${y}px)`, offset: Math.min(1, gone / long) }
      })
      canvas.append(dot)
      const duration = Math.min(DOT_MS[1], Math.max(DOT_MS[0], (long / PACE) * 1_000))
      const run = dot.animate(frames, {
        duration,
        delay: n * 160,
        easing: 'ease-in-out',
        fill: 'both',
      })
      const off = () => dot.remove()
      run.addEventListener('finish', off)
      run.addEventListener('cancel', off)
    }
  }

  // ── all of it ───────────────────────────────────────────────────────────────

  function drawn() {
    const { tade, team, is } = view
    const rest = !isActive(team)
    const opened = team.boxes.find((row) => row.key === open)
    if (opened === undefined) open = null
    const rows = rest && !unfolded && open === null ? [] : team.boxes
    wide = canvas.clientWidth || wide
    laid = graphOf(rows, wide || ROOM)

    textIn(tile, tade.mono)
    const tone = `team-tile tone-${tade.tone}`
    if (tile.className !== tone) tile.className = tone
    textIn(name, tade.name)
    textIn(now, is.now)
    now.title = is.now
    textIn(
      counts,
      countsSaid(team)
        .map((one) => one.said)
        .join(', '),
    )
    root.className = `tg-root is-${is.tone}`
    keyed(
      marks,
      headMarks(team),
      (one) => one.key,
      (one) => into(el('span', { class: `team-c tc-${one.key}` }), markOf(one.key), el('b')),
      (item, one) => textIn(item.lastChild, String(one.n)),
    )
    resting.hidden = !rest || team.boxes.length === 0
    textIn(resting.querySelector('.btn-words'), `${team.boxes.length} resting`)
    resting.setAttribute('aria-expanded', rows.length > 0 ? 'true' : 'false')

    const fill = () => {
      body.hidden = rows.length === 0
      canvas.style.height = `${laid.high}px`
      if (open === null) {
        box?.node.remove()
        box = null
      } else if (box?.key !== open) {
        box?.node.remove()
        box = boxOf(opened)
        node.append(box.node)
      }
      box?.update(opened)
    }
    // Other room for the words under it: they are left where they were being read.
    const next = `${laid.high}|${open}`
    if (next === size) fill()
    else talk.through(fill)
    size = next

    keyed(
      lines,
      laid.lines.map((line, at) => ({ ...line, at })),
      (one) => String(one.at),
      () => el('i'),
      (item, one) => {
        for (const [side, of] of [
          ['left', one.x],
          ['top', one.y],
          ['width', one.w],
          ['height', one.h],
        ])
          item.style[side] = `${Math.round(of)}px`
      },
    )
    keyed(list, laid.cells, (one) => one.row.key, cellNode, cellIn)
  }

  return {
    /** Whose box is open here, so it never leaves from under somebody (`teamIn`). */
    open: () => open,
    /** The conversation is not on the screen: what happens until it is again is not flown. */
    rest() {
      was = null
      node.hidden = true
    },
    /** `is` is what the orchestrator is doing (`doingOf`), `lines` its conversation's. */
    draw({ tade, team, is, rows, lines: said, store }) {
      if (store !== front) {
        front = store
        was = null
        open = null
        unfolded = false
      }
      view = { tade, team, is }
      const hidden = team.boxes.length === 0
      // The row is above the words: the conversation holds the reader while it appears or goes.
      if (node.hidden === hidden) talk.over(node)
      else
        talk.through(() => {
          talk.over(node)
          node.hidden = hidden
        })
      drawn()
      const looked = document.visibilityState !== 'hidden'
      // A machine not heard from yet has said nothing that could be new.
      if (was !== null && looked) fly(flightsIn(was, rows, said))
      was = store.had && looked ? momentOf(rows, said) : null
    },
  }
}
