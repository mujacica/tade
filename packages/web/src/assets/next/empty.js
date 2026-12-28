// The pane with nothing open, as the window's empty pane: Tade's mark,
// turning now and then — the very frames, pace and words the window draws,
// from `@tade/core`'s `tade-mark.ts` (served as `tade-mark.js`) — and — on a machine, never on the Inbox — the two ways to
// start something there, + New agent and Open project. Never a dashboard of
// counters: what needs you is the Inbox's, and a machine's figures are its own
// screen's (`machine-screen.js`), which also borrows the parts below.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { EMPTY_PANE, emptyPaneIn, markFrames, QUIET_PACE, turningRoom } from '../tade-mark.js'
import { HOME, pathOf } from './place.js'

/** A part of a screen: a heading, and what is under it. */
export function partOf(title) {
  const node = el('section', { class: 'sec machine-part' })
  const head = el('header')
  head.append(el('h3', { text: title }))
  const body = el('div', { class: 'machine-body' })
  return { node: into(node, head, body), head, body }
}

/** Facts as a list of names and words. */
export function factsIn(dl, facts) {
  keyed(
    dl,
    facts.map((one) => ({ ...one, key: one.key ?? one.name })),
    (one) => one.key,
    () => into(el('div', { class: 'fact' }), el('dt'), el('dd')),
    (item, one) => {
      textIn(item.children[0], one.name)
      textIn(item.children[1], one.words)
      classOn(item.children[1], 'is-bad', one.tight === true)
      if (one.why !== undefined && item.title !== one.why) item.title = one.why
    },
  )
}

/** Where the empty pane's presses go: a new agent in `project` (or any), and opening a project. */
export function emptyActs(project) {
  return {
    start: pathOf({ ...HOME, view: 'start', at: project ?? '' }),
    open: pathOf({ ...HOME, view: 'folders' }),
  }
}

/** The side of each of the mark's squares, in its pixels: the window's empty pane at its largest. */
const SIDE = 4
/** The room it turns in (`turningRoom(SIDE)`), which `inbox.css`'s `.quiet-mark` grid is drawn at. */
export const MARK_BOX = turningRoom(SIDE)

/**
 * The mark's poses as lit pixels: each of a frame's rows is half-block cells
 * (`▀▄█`), two square pixels a cell, as `markFrames` draws them for the window.
 */
export function markPixels(frame) {
  const lit = []
  for (const row of frame.rows) {
    const cells = [...row]
    lit.push(cells.map((one) => one === '▀' || one === '█'))
    lit.push(cells.map((one) => one === '▄' || one === '█'))
  }
  return lit
}

/** Which pose is shown `ms` into the cycle, and how long until the next one. */
export function poseAt(frames, ms) {
  const cycle = frames.reduce((sum, one) => sum + one.ms, 0)
  let into = ((ms % cycle) + cycle) % cycle
  for (const [at, one] of frames.entries()) {
    if (into < one.ms) return { at, next: one.ms - into }
    into -= one.ms
  }
  return { at: 0, next: frames[0].ms }
}

/**
 * The mark, drawn from `@tade/core`'s own frames (`tade-mark.js`, generated
 * from it): a grid of square pixels, turned at the window's quiet pace while
 * it is on screen, and still where the person asked for less motion.
 */
function markOf() {
  const frames = markFrames(SIDE, QUIET_PACE)
  const poses = frames.map(markPixels)
  const box = MARK_BOX
  const node = el('div', { class: 'quiet-mark', attrs: { role: 'img' } })
  node.setAttribute('aria-label', EMPTY_PANE.label)
  const pixels = []
  for (let n = 0; n < box * box; n++) pixels.push(el('span'))
  into(node, ...pixels)
  let shown = -1
  let timer = null
  const from = Date.now()
  const draw = (at) => {
    if (at === shown) return
    shown = at
    for (const [y, row] of poses[at].entries())
      for (const [x, on] of row.entries()) classOn(pixels[y * box + x], 'on', on)
  }
  const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const tick = () => {
    timer = null
    if (still()) return draw(0)
    const pose = poseAt(frames, Date.now() - from)
    draw(pose.at)
    timer = setTimeout(tick, pose.next)
  }
  draw(0)
  return {
    node,
    /** Turning while it is on screen, and no timer at all while it is not. */
    on(shownNow) {
      if (shownNow && timer === null) tick()
      if (!shownNow && timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    },
  }
}

/**
 * Whether the pane on a wide screen is the empty one, and whose: on the Inbox
 * with nothing open, nothing on the card and no screen of its own, it is the
 * mark alone — never an agent nobody picked, and nothing to press. `null`
 * where something else has the pane.
 */
export function emptyOf({ alone, screen, talk, read, open, carded, inbox }) {
  if (alone || screen || talk || read !== null || open !== null || carded) return null
  return { inbox }
}

/** The pane on a wide screen when nothing is open: Tade's mark, and on a machine what starts work. */
export function emptyScreen() {
  const node = el('main', { class: 'pane empty-pane', attrs: { tabindex: '-1' } })
  const mark = markOf()
  // Made as a draw with no project leaves it, so the pane is the same whether
  // or not a draw ever showed it before something else was opened.
  const to = emptyActs(null)
  const start = el('a', {
    class: 'btn btn-main',
    text: EMPTY_PANE.start.label,
    attrs: { href: to.start },
  })
  const open = el('a', { class: 'btn', text: EMPTY_PANE.open.label, attrs: { href: to.open } })
  const where = el('p', { class: 'empty-in quiet' })
  where.hidden = true
  const acts = into(el('div', { class: 'empty-acts' }), start, open)
  into(node, mark.node, acts, where)
  return {
    node,
    /** `{ inbox, project }`: the Inbox shows the mark alone; a machine, its presses under it. */
    update(view) {
      mark.on(true)
      const inbox = view.inbox === true
      classOn(node, 'is-inbox', inbox)
      acts.hidden = inbox
      where.hidden = inbox || !view.project
      if (inbox) return
      const to = emptyActs(view.project ?? null)
      if (start.getAttribute('href') !== to.start) start.setAttribute('href', to.start)
      if (open.getAttribute('href') !== to.open) open.setAttribute('href', to.open)
      textIn(where, view.project ? emptyPaneIn(view.project) : '')
    },
    /** Off screen: the mark stops asking for frames. */
    rest() {
      mark.on(false)
    },
  }
}
