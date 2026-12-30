// Who is working for an orchestrator, from the top bar: one calm press (its letter, what it does,
// and how many of its agents run, turning as the Agents rows do), which opens a compact panel at it.
// On a desk a dropdown under the press; on a phone or a Duo a sheet from the top bar down, inside the
// safe area and clear of the screens' rail or bar and of the composer (`place`). One line heads it —
// the orchestrator's letter, its state and a mark and a figure for each kind there is any of — and
// each agent is the Agents side's own two-line row (`.ag`): its mark, name and project with its
// tokens, then what it does with its time. A tap opens the agent; ⋯, or a swipe left, opens its
// menu, where Stop and Remove are, by the rules the sidebar's rows go by. The rules are `team.js`'s.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { chatOf, talkOf } from '../store.js'
import { leaving } from './agent-lifecycle.js'
import { menuTrigger } from './agent-row-actions.js'
import { rowMark } from './folds.js'
import { button, markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'
import { rowsOfTalk, tadesOf } from './talks.js'
import { countsSaid, doingOf, figuresOf, headMarks, LEAVES, lineSaid, teamIn } from './team.js'
import { keepTeam, teamKept } from './team-kept.js'

/** A dropdown's widest; narrower room than `SHEET_FROM` is filled whole, as a sheet. */
const OVER_MOST = 440
const SHEET_FROM = 560
/** How far it keeps from every edge it is held inside, and from the press. */
const EDGE = 8
const BELOW = 6
/** How far a row is swiped left before letting go opens its menu, as the sidebar's (`list.js`). */
const SWIPE = 72

const shown = (node) => node !== null && node.checkVisibility?.() !== false

/**
 * `talk` is the page's conversations (`talksIn`): whose is in front, and the box you type in. `slot`
 * is the place in the top bar for the press that opens `node`. `pane` carries out a row's menu, by
 * the rules the sidebar's rows go by.
 */
export function teamOn(ctx, node, talk, slot = null, pane = null) {
  const kept = teamKept()
  let front = null
  let showing = false
  let gone = false

  // The press: the orchestrator's letter, the word for what it does, and what its agents add up to.
  const bar = el('button', {
    class: 'team-press',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'team-body' },
  })
  const barTile = el('span', { class: 'team-press-tile', attrs: { 'aria-hidden': 'true' } })
  const barWord = el('span', { class: 'team-press-word', attrs: { 'aria-hidden': 'true' } })
  const barWords = el('span', { class: 'team-press-n', attrs: { 'aria-hidden': 'true' } })
  const barSaid = el('span', { class: 'sr-only' })
  into(bar, barTile, barWord, barWords, barSaid)
  bar.hidden = true
  bar.addEventListener('click', () => shows(!showing))
  // Beside them, what was asked of it: its own to-do list (`todos.js`).
  const todos = el('a', { class: 'team-press team-todos', attrs: { 'aria-label': 'To-do list' } })
  into(todos, icon('check'), el('span', { class: 'team-press-word', text: 'To-do' }))
  slot?.append(bar, todos)
  node.hidden = true
  node.setAttribute('role', 'dialog')
  node.setAttribute('aria-label', 'Who is working')

  // The head, one line: the letter, the name, its state, and the counts there are any of.
  const boss = el('button', { class: 'team-boss', attrs: { type: 'button' } })
  const tile = el('span', { class: 'team-tile', attrs: { 'aria-hidden': 'true' } })
  const name = el('b')
  const state = el('span', { class: 'team-state' })
  const counts = el('span', { class: 'team-counts', attrs: { 'aria-hidden': 'true' } })
  const said = el('span', { class: 'sr-only' })
  into(boss, tile, name, state, counts, said)
  boss.addEventListener('click', () => {
    shows(false)
    talk.type()
  })
  const body = el('div', { class: 'scroll team-body', attrs: { id: 'team-body' } })
  const list = el('ul', { class: 'team-list' })
  const foot = el('div', { class: 'team-foot' })
  const more = button('', {
    kind: 'quiet',
    does: () => {
      gone = !gone
      ctx.paint()
    },
  })
  const leave = el('label', { class: 'team-leave' })
  const pick = el('select')
  for (const minutes of LEAVES)
    into(
      pick,
      el('option', {
        text: minutes === null ? 'Never' : `${minutes} min`,
        attrs: { value: String(minutes) },
      }),
    )
  pick.value = String(kept.minutes)
  pick.addEventListener('change', () => {
    kept.minutes = pick.value === 'null' ? null : Number(pick.value)
    keepTeam(kept, ctx.now())
    ctx.paint()
  })
  into(leave, 'Finished leave after ', pick)
  into(foot, more, leave)
  into(body, list, foot)
  // The device's own edges, measured as the page's CSS has them (`--sat`…`--sal`).
  const probe = el('span', { class: 'team-probe', attrs: { 'aria-hidden': 'true' } })
  into(node, boss, body, probe)

  function shows(on) {
    if (on === showing) return
    showing = on
    node.hidden = !on
    classOn(bar, 'is-open', on)
    bar.setAttribute('aria-expanded', on ? 'true' : 'false')
    if (on) {
      place()
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('keydown', escaped, true)
      globalThis.addEventListener?.('resize', place)
    } else {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escaped, true)
      globalThis.removeEventListener?.('resize', place)
    }
  }

  function insets() {
    const style = globalThis.getComputedStyle?.(probe)
    const px = (side) => Number.parseFloat(style?.[`padding${side}`] ?? '') || 0
    return { top: px('Top'), right: px('Right'), bottom: px('Bottom'), left: px('Left') }
  }

  /**
   * At the press, inside everything it must keep clear of: the safe area, the screens' rail down the
   * right or their bar along the bottom, the composer, and on a fold the half the press is on. Wide
   * room is a dropdown under the press, its right edge at the press's; narrow room is filled whole.
   */
  function place() {
    const at = bar.getBoundingClientRect?.()
    const wide = globalThis.innerWidth ?? 0
    const high = globalThis.innerHeight ?? 0
    if (at === undefined || wide === 0 || high === 0) return
    const safe = insets()
    let left = safe.left + EDGE
    let right = wide - safe.right - EDGE
    let bottom = high - safe.bottom - EDGE
    const tabs = document.querySelector('body > .tabs')
    if (shown(tabs)) {
      const r = tabs.getBoundingClientRect()
      if (r.width > 0 && r.height > r.width && r.left < right + EDGE) right = r.left - EDGE
      else if (r.height > 0 && r.width >= r.height && r.top < bottom + EDGE) bottom = r.top - EDGE
    }
    const field = document.querySelector('.tade .talk-field')
    if (shown(field)) {
      const r = field.getBoundingClientRect()
      if (r.height > 0 && r.top > at.bottom) bottom = Math.min(bottom, r.top - EDGE)
    }
    const halves = globalThis.viewport?.segments ?? globalThis.visualViewport?.segments ?? []
    if (halves.length === 2 && Math.abs((halves[0].top ?? 0) - (halves[1].top ?? 0)) < 1) {
      const mid = (at.left + at.right) / 2
      const half = [...halves].find((one) => mid >= one.left && mid <= one.left + one.width)
      if (half !== undefined) {
        left = Math.max(left, half.left + EDGE)
        right = Math.min(right, half.left + half.width - EDGE)
      }
    }
    const room = Math.max(0, right - left)
    const width = room < SHEET_FROM ? room : Math.min(OVER_MOST, room)
    const x = Math.max(left, Math.min(at.right - width, right - width))
    const top = at.bottom + BELOW
    classOn(node, 'is-sheet', room < SHEET_FROM)
    node.style.left = `${Math.round(x)}px`
    node.style.top = `${Math.round(top)}px`
    node.style.width = `${Math.round(width)}px`
    node.style.maxHeight = `${Math.max(120, Math.floor(bottom - top))}px`
  }

  /**
   * A row's menu and Remove's confirm are modal dialogs over the page, outside `node`: a press or an
   * Escape in one is that dialog's, so the panel stays open under it until it closes.
   */
  const above = (event) => event.target?.closest?.('dialog[open], .wmenu') != null

  function outside(event) {
    if (above(event)) return
    if (!node.contains(event.target) && !bar.contains(event.target)) shows(false)
  }

  function escaped(event) {
    if (event.key !== 'Escape' || above(event)) return
    event.stopPropagation()
    event.preventDefault()
    shows(false)
    bar.focus()
  }

  // ── one agent ───────────────────────────────────────────────────────────────

  function rowNode() {
    const item = el('li', { class: 'team-agent' })
    const link = el('a', { class: 'ag team-row' })
    const top = el('span', { class: 'ag-1' })
    into(top, el('b'), el('span', { class: 'team-project' }), el('span', { class: 'ag-t' }))
    const what = el('span', { class: 'ag-s' })
    into(what, el('span', { class: 'ag-w' }), el('span', { class: 'ag-r' }))
    into(link, markOf('idle'), top, what)
    link.addEventListener('click', () => shows(false))
    const menu = menuTrigger(button('', { kind: 'bare team-more', icon: 'more' }), (from, edge) =>
      pane?.rowMenu(item.tadeRow, link.getAttribute('href'), from, edge),
    )
    swipeOn(item, link, menu)
    return into(item, link, menu)
  }

  /** A swipe left opens its menu, where Stop and Remove are; a swipe never acts by itself. */
  function swipeOn(item, link, menu) {
    let from = null
    item.addEventListener(
      'touchstart',
      (event) => {
        const one = event.touches?.[0]
        from = one ? { x: one.clientX, y: one.clientY } : null
      },
      { passive: true },
    )
    item.addEventListener(
      'touchmove',
      (event) => {
        const one = event.touches?.[0]
        if (from === null || !one) return
        const dx = Math.min(0, one.clientX - from.x)
        if (Math.abs(one.clientY - from.y) > Math.abs(dx)) from = null
        link.style.transform = from === null ? '' : `translateX(${Math.max(dx, -SWIPE)}px)`
      },
      { passive: true },
    )
    item.addEventListener('touchend', (event) => {
      const one = event.changedTouches?.[0]
      const went = from !== null && one ? from.x - one.clientX : 0
      link.style.transform = ''
      from = null
      if (went >= SWIPE) menu.click()
    })
  }

  function rowIn(item, row, now) {
    item.tadeRow = row
    const [link, menu] = item.children
    const [mark, top, what] = link.children
    const [title, project, tokens] = top.children
    const [words, time] = what.children
    const look = rowMark(row)
    markIn(mark, look)
    const figures = figuresOf(row, now)
    textIn(title, row.name)
    textIn(project, row.project)
    textIn(tokens, figures.tokens)
    textIn(words, lineSaid(row))
    textIn(time, figures.runtime)
    const klass = `ag team-row is-${look}`
    if (link.className !== klass) link.className = klass
    const href = pathOf({ ...HOME, task: row.id })
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
    link.setAttribute('aria-label', `${row.name}, ${row.project}: ${lineSaid(row)}`)
    menu.setAttribute('aria-label', `More about ${row.name}`)
    menu.hidden = pane === null || row.task === null || row.task === undefined
  }

  /**
   * The press, as calm as it can be: the letter, a word only while the orchestrator works or somebody
   * is waiting, and a mark with how many for each kind that is not nought — `⠋ 2  ! 1`, never a 0.
   */
  function pressIn(tade, is, team, busy) {
    textIn(barTile, tade.mono)
    const tone = `team-press-tile tone-${tade.tone}`
    if (barTile.className !== tone) barTile.className = tone
    const word = busy
      ? is.now === 'Thinking'
        ? 'Thinking'
        : 'Working'
      : is.tone === 'need'
        ? is.state
        : ''
    textIn(barWord, word)
    barWord.hidden = word === ''
    const look = `team-press is-${busy ? 'work' : is.tone}`
    if (bar.dataset.look !== look) {
      bar.className = look
      bar.dataset.look = look
      classOn(bar, 'is-open', showing)
    }
    marksIn(
      barWords,
      headMarks(team).filter((one) => one.key !== 'done'),
      'team-press-c',
    )
    const told = countsSaid(team).filter((one) => one.key !== 'done' && !one.said.startsWith('0 '))
    const words = [`${tade.name}: ${busy ? word : is.state}`, ...told.map((one) => one.said)].join(
      ', ',
    )
    textIn(barSaid, words)
    if (bar.title !== words) bar.title = words
  }

  function marksIn(at, marks, klass) {
    keyed(
      at,
      marks,
      (one) => one.key,
      (one) => into(el('span', { class: `${klass} tc-${one.key}` }), markOf(one.key), el('b')),
      (item, one) => textIn(item.lastChild, String(one.n)),
    )
  }

  return {
    /** `on` is whether the conversation has the page; `store` is the machine's that is drawn. */
    look({ on, store, rows, now }) {
      if (!on) {
        shows(false)
        bar.hidden = true
        return
      }
      const all = talk.here(store) ? talk.shown() : []
      const tades = tadesOf(all, rows)
      const tade = tades.find((one) => one.on) ?? tades[0]
      const list = pathOf({ ...HOME, view: 'todos', at: tade.id ?? '' })
      if (todos.getAttribute('href') !== list) todos.setAttribute('href', list)
      // Another machine's is read on it.
      todos.hidden = !talk.here(store)
      // One being removed is gone while its Undo is held, as it is from the sidebar.
      const here = rowsOfTalk(rows, all, tade.id).filter((row) => !leaving.has(row.key))
      draw({ tade, rows: here, store: talk.store(store), now })
    },
  }

  /** `tade` is who is in front, `rows` the agents that are its, `store` its conversation's. */
  function draw({ tade, rows, store, now }) {
    // Each orchestrator's conversation is a store of its own, and each machine's is.
    if (store !== front) {
      front = store
      gone = false
    }
    const lines = chatOf(store)
    const byId = new Map(rows.map((row) => [row.id, row]))
    const looked = document.visibilityState !== 'hidden'
    let first = false
    for (const row of looked ? rows : [])
      if (row.group === 'done' && !((kept.seen.get(row.key) ?? 0) >= (row.at ?? 1))) {
        kept.seen.set(row.key, now)
        first = true
      }
    if (first) keepTeam(kept, now)
    const team = teamIn(rows, { ...kept, now })

    const busy = talkOf(store)?.busy === true
    const is = doingOf(team, lines, busy, byId)
    textIn(tile, tade.mono)
    const tone = `team-tile tone-${tade.tone}`
    if (tile.className !== tone) tile.className = tone
    textIn(name, tade.name)
    textIn(state, is.state)
    boss.title = is.now
    const look = `team-boss is-${is.tone}`
    if (boss.className !== look) boss.className = look
    marksIn(counts, headMarks(team), 'team-c')
    textIn(said, [is.now, ...countsSaid(team).map((one) => one.said)].join(', '))
    pressIn(tade, is, team, busy)

    const rowsShown = gone ? [...team.boxes, ...team.gone] : team.boxes
    keyed(
      list,
      rowsShown,
      (row) => row.key,
      rowNode,
      (item, row) => rowIn(item, row, now),
    )

    more.hidden = team.gone.length === 0
    textIn(
      more.querySelector('.btn-words'),
      gone ? 'Hide finished earlier' : `${team.gone.length} finished earlier`,
    )
    more.setAttribute('aria-expanded', gone ? 'true' : 'false')
    leave.hidden = team.done === 0 && team.gone.length === 0
    foot.hidden = more.hidden && leave.hidden

    // Nobody to show, and nothing to say: no press at all, rather than a nought.
    bar.hidden = rowsShown.length === 0 && team.gone.length === 0 && !busy
    if (bar.hidden) shows(false)
    if (showing) place()
  }
}
