// The orchestrators are the Agents page's own project tabs (`projectTabsOf`), at the top bar's left
// edge where its project tabs start, with any project row beside them: another tab switches the page
// in one press; the selected tab opens who is working for it.
// Where the row does not fit, the selected tab and a ▾ remain, and ▾ lists the others in the same
// tabs. The panel is unchanged — on a desk a dropdown under the selected tab; on a phone or a Duo a
// sheet from the top bar down, inside the safe area and clear of the screens' rail or bar and of the
// composer (`place`). One line heads it, and each agent is the Agents side's own two-line row (`.ag`).
// A tap opens the agent; ⋯, or a swipe left, opens its menu, by the sidebar's rules (`team.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { chatOf, talkOf } from '../store.js'
import { leaving } from './agent-lifecycle.js'
import { menuTrigger } from './agent-row-actions.js'
import { projectTabsOf } from './agents.js'
import { rowMark } from './folds.js'
import { button, markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'
import { rowsOfTalk, tadesOf } from './talks.js'
import { countsSaid, doingOf, figuresOf, headMarks, LEAVES, lineSaid, teamIn } from './team.js'
import { graphOn } from './team-graph.js'
import { keepTeam, teamKept } from './team-kept.js'

/** A dropdown's widest; narrower room than `SHEET_FROM` is filled whole, as a sheet. */
const OVER_MOST = 440
const SHEET_FROM = 560
/** How far it keeps from every edge it is held inside, and from the selected tab. */
const EDGE = 8
const BELOW = 6
/** How far a row is swiped left before letting go opens its menu, as the sidebar's (`list.js`). */
const SWIPE = 72

const shown = (node) => node !== null && node.checkVisibility?.() !== false

/**
 * `talk` is the page's conversations (`talksIn`): whose is in front, the box you type in, and the
 * one door that picks another. `slot` is the place in the top bar for the tabs. `pane` carries out
 * a row's menu, by the rules the sidebar's rows go by.
 */
export function teamOn(ctx, node, talk, slot = null, pane = null) {
  const kept = teamKept()
  let front = null
  let showing = false
  let gone = false
  let compact = false
  let menuOpen = false
  let listed = []

  // The top bar makes the slot beside Find. Move it before the flexible project row once the tabs
  // exist, so they start where Agents' projects do; the empty slot elsewhere never affects that row.
  const top = slot?.parentNode
  const projects = top?.querySelector('.top-tabs')
  if (slot && top && projects) top.insertBefore(slot, projects)

  // The very component and classes the project switcher uses. A button's key is its orchestrator's.
  const bar = el('div', { class: 'team-talks-wrap' })
  const switcher = projectTabsOf((key) => picked(listed.find((one) => one.key === key)))
  const others = projectTabsOf((key) => picked(listed.find((one) => one.key === key)))
  switcher.node.classList.add('team-talks')
  const menu = el('div', {
    class: 'team-talk-menu',
    attrs: { id: 'team-orchestrators', 'aria-label': 'Other orchestrators' },
  })
  menu.append(others.node)
  const otherPress = button('', {
    kind: 'bare team-talk-more',
    icon: 'chevron',
    label: 'Other orchestrators',
    does: () => {
      shows(false)
      menuShows(!menuOpen)
    },
  })
  otherPress.setAttribute('aria-expanded', 'false')
  otherPress.setAttribute('aria-controls', 'team-orchestrators')
  otherPress.hidden = true
  menu.hidden = true
  // Beside them, what was asked of the one in front: its own to-do list (`todos.js`).
  const todos = el('a', { class: 'team-todos', attrs: { 'aria-label': 'To-do list' } })
  into(todos, icon('check'), el('span', { text: 'To-do' }))
  // And what its agents wrote (`docs-screen.js`).
  const docs = el('a', { class: 'team-todos', attrs: { 'aria-label': 'Documents' } })
  into(docs, icon('file'), el('span', { text: 'Documents' }))
  into(bar, switcher.node, otherPress, todos, docs, menu)
  bar.hidden = true
  if (slot) slot.hidden = true
  slot?.append(bar)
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
  // On a phone or a Duo the top row has room for the tabs alone: its two lists are here, under its name.
  const links = el('div', { class: 'team-links' })
  into(node, boss, links, body, probe)

  const selected = () => switcher.node.querySelector('.ptab.on')

  function shows(on) {
    if (on === showing) return
    showing = on
    if (on) menuShows(false)
    node.hidden = !on
    classOn(bar, 'is-open', on)
    selected()?.setAttribute('aria-expanded', on ? 'true' : 'false')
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

  /** Another tab switches in one press; the selected one opens (or closes) its team. */
  function picked(one) {
    if (one === undefined) return
    menuShows(false)
    if (one.on) return shows(!showing)
    shows(false)
    talk.pick(one.id)
  }

  function menuShows(on) {
    menuOpen = on && compact && listed.length > 1
    menu.hidden = !menuOpen
    otherPress.setAttribute('aria-expanded', menuOpen ? 'true' : 'false')
    if (menuOpen) {
      document.addEventListener('pointerdown', outsideMenu, true)
      document.addEventListener('keydown', escapedMenu, true)
    } else {
      document.removeEventListener('pointerdown', outsideMenu, true)
      document.removeEventListener('keydown', escapedMenu, true)
    }
  }

  function outsideMenu(event) {
    if (!bar.contains(event.target)) menuShows(false)
  }

  function escapedMenu(event) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    menuShows(false)
    otherPress.focus()
  }

  function setCompact(on) {
    compact = on && listed.length > 1
    classOn(bar, 'is-compact', compact)
    otherPress.hidden = !compact
    if (!compact) menuShows(false)
  }

  /** All the tabs stay in the same row until its own measured room runs out. Measuring must not
   * close ▾: a stream's next paint is not a press outside it. */
  function fit() {
    const row = switcher.node.querySelector('.ptabs-row')
    if (row === null || listed.length < 2) return setCompact(false)
    const was = compact
    const moreHidden = otherPress.hidden
    classOn(bar, 'is-compact', false)
    otherPress.hidden = true
    const doesNotFit = (row.scrollWidth ?? 0) > (row.clientWidth ?? 0) + 1
    classOn(bar, 'is-compact', was)
    otherPress.hidden = moreHidden
    setCompact(doesNotFit)
  }

  /** The shared project tabs, with only running and waiting counted — each above nought. */
  function tabsIn(all) {
    listed = all.map((one) => ({ ...one, key: one.id ?? 'own' }))
    const views = listed.map((one) => ({
      key: one.key,
      name: one.name,
      accent: one.tone,
      on: one.on,
      counts: [
        ...(one.running > 0 ? [{ key: 'work', glyph: '⠿', n: one.running }] : []),
        ...(one.waiting > 0 ? [{ key: 'need', glyph: '!', n: one.waiting }] : []),
      ],
      href: '',
    }))
    switcher.update(views)
    const elsewhere = listed.filter((one) => !one.on)
    others.update(views.filter((one) => !one.on))
    const said = (one) =>
      [
        one.name,
        ...(one.running > 0 ? [`${one.running} running`] : []),
        ...(one.waiting > 0 ? [`${one.waiting} waiting`] : []),
      ].join(', ')
    for (const [at, link] of [...switcher.node.querySelectorAll('.ptab')].entries()) {
      const one = listed[at]
      const words = one.on
        ? `${said(one)}, selected; open who is working`
        : `Switch to ${said(one)}`
      // The visible name and counts are its accessible name; the title says what a press does.
      link.removeAttribute('aria-label')
      link.title = words
      if (one.on) {
        link.setAttribute('aria-controls', 'team-body')
        link.setAttribute('aria-haspopup', 'dialog')
        link.setAttribute('aria-expanded', showing ? 'true' : 'false')
      } else {
        link.removeAttribute('aria-controls')
        link.removeAttribute('aria-haspopup')
        link.removeAttribute('aria-expanded')
      }
    }
    for (const [at, link] of [...others.node.querySelectorAll('.ptab')].entries()) {
      const words = `Switch to ${said(elsewhere[at])}`
      link.removeAttribute('aria-label')
      link.title = words
    }
    fit()
  }

  function insets() {
    const style = globalThis.getComputedStyle?.(probe)
    const px = (side) => Number.parseFloat(style?.[`padding${side}`] ?? '') || 0
    return { top: px('Top'), right: px('Right'), bottom: px('Bottom'), left: px('Left') }
  }

  /**
   * At the selected tab, inside everything it must keep clear of: the safe area, the screens' rail
   * down the right or their bar along the bottom, the composer, and on a fold the half it is on. Wide
   * room is a dropdown under the tab, its right edge at the tab's; narrow room is filled whole.
   */
  function place() {
    const at = (selected() ?? bar).getBoundingClientRect?.()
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
    ;(selected() ?? otherPress).focus()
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

  function marksIn(at, marks, klass) {
    keyed(
      at,
      marks,
      (one) => one.key,
      (one) => into(el('span', { class: `${klass} tc-${one.key}` }), markOf(one.key), el('b')),
      (item, one) => textIn(item.lastChild, String(one.n)),
    )
  }

  globalThis.addEventListener?.('resize', fit)

  // The same agents as a graph over the conversation, always there; the panel has their menus and
  // how long a finished one stays.
  const graph = graphOn(ctx, talk, pane)

  return {
    /** `on` is whether the conversation has the page; `store` is the machine's that is drawn. */
    look({ on, side = false, store, rows, now }) {
      if (!on) {
        shows(false)
        menuShows(false)
        bar.hidden = true
        if (slot) slot.hidden = true
        if (!side) return graph.rest()
        // Docked at a side, it has the graph and no tabs of its own.
        const all = talk.here(store) ? talk.shown() : []
        const tades = tadesOf(all, rows)
        return draw({ ...inFront(tades, all, rows), store: talk.store(store), now })
      }
      bar.hidden = false
      if (slot) slot.hidden = false
      const all = talk.here(store) ? talk.shown() : []
      const tades = tadesOf(all, rows)
      tabsIn(tades)
      const tade = tades.find((one) => one.on) ?? tades[0]
      const its = pathOf({ ...HOME, view: 'todos', at: tade.id ?? '' })
      if (todos.getAttribute('href') !== its) todos.setAttribute('href', its)
      // Tade's own among several is `@tade` to the machine's list of them; alone, it is every project's.
      const of = all.length < 2 ? '' : (tade.id ?? '@tade')
      const wrote = pathOf({ ...HOME, view: 'docs', at: of })
      if (docs.getAttribute('href') !== wrote) docs.setAttribute('href', wrote)
      const narrow = globalThis.matchMedia?.('(max-width: 1100px)').matches === true
      if (narrow !== (todos.parentNode === links)) {
        if (narrow) links.append(todos, docs)
        else menu.before(todos, docs)
      }
      links.hidden = !narrow
      // Another machine's lists are read on it.
      todos.hidden = docs.hidden = !talk.here(store)
      draw({ ...inFront(tades, all, rows), store: talk.store(store), now })
    },
  }

  /** Who is in front, and its agents: one being removed is gone while its Undo is held. */
  function inFront(tades, all, rows) {
    const tade = tades.find((one) => one.on) ?? tades[0]
    return { tade, rows: rowsOfTalk(rows, all, tade.id).filter((row) => !leaving.has(row.key)) }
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
    const team = teamIn(rows, { ...kept, now, open: graph.open() })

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

    graph.draw({ tade, team, is, rows, lines, store })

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

    if (showing) place()
  }
}
