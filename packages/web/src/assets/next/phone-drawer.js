// The drawer Tade's mark opens, at every size: machines, then the screens —
// the rail's four (`frame.js`), with Terminals after Tade on a phone or Duo —
// and nothing more: Groups, Projects and Accounts are Settings', Automations and
// Branches the Agents side's sections, Proposed work the Inbox's (`moved`) —
// and at its foot Documents, Usage, Extensions and Settings (`FOOT`),
// which a narrow page has nowhere else. The projects are along the top at every size, always in
// view. The machine pill opens rail.js's own sheet.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { button, sheetGestures } from './make.js'
import { HOME, pathOf, shellList } from './place.js'
import { PLAIN_VIEWS } from './plain.js'
import { partsIn, talkPress, talkPressIn } from './rail.js'

/** The screens that are not settings, here rather than in Settings: Usage, at the foot. */
export const MORE = ['usage']

/** At the drawer's foot, with an icon each: what the foot bar holds wider. */
export const FOOT = [
  { view: 'docs', word: 'Documents', icon: 'file' },
  { view: 'usage', word: 'Usage', icon: 'usage' },
  { view: 'extensions', word: 'Extensions', icon: 'extensions' },
  { view: 'settings', word: 'Settings', icon: 'settings' },
]

/**
 * Whether a foot link is the screen open: Settings is lit on every screen that
 * is a setting — Groups, Projects and Accounts among them, which are Settings'
 * and no place of their own (`settings-home.js`) — but Usage and Extensions,
 * which have their own press beside it. The foot bar's two presses ask the same.
 */
export const footOn = (view, now) =>
  view === now ||
  (view === 'settings' &&
    PLAIN_VIEWS.includes(now) &&
    ![...MORE, ...FOOT.map((one) => one.view)].includes(now))

/** How near the left edge a finger starts a drawer swipe, and how far it travels. */
export const DRAWER_EDGE = 24
export const DRAWER_SWIPE = 72

/**
 * The drawer and the machines' sheet, one open at a time: each `[sheet, press]`
 * is what opens and the press focus goes back to when it closes.
 */
export function sheetsOf(...pairs) {
  return {
    open(one) {
      for (const [other] of pairs) if (other !== one) other.close()
      one.open()
    },
    close() {
      const [drawn, back] = pairs.find(([one]) => one.node.open) ?? pairs[0]
      drawn.close()
      if (back.isConnected && back.checkVisibility?.() !== false) back.focus()
    },
  }
}

/** A touch on a phone, never a mouse drag or a gesture that starts in a field. */
function finger(event) {
  const touch =
    event.pointerType === 'touch' ||
    (globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? false)
  return (
    touch &&
    (globalThis.matchMedia?.('(max-width: 720px)')?.matches ?? true) &&
    event.isPrimary !== false &&
    !event.target?.closest?.('input, textarea, select, [contenteditable="true"]')
  )
}

/**
 * A right swipe from the left edge opens the drawer; a left swipe across it
 * closes it. Outside press and Escape come from the shared sheet gestures.
 */
export function drawerGestures(node, open, close, edge = document) {
  let held = null
  let swallow = false
  const reset = () => {
    held = null
    node.classList.remove('is-swiping')
  }
  const clicked = (event) => {
    if (!swallow) return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation?.()
    swallow = false
  }
  edge.addEventListener('click', clicked, true)
  edge.addEventListener('pointerdown', (event) => {
    if (node.open || !finger(event) || (event.clientX ?? 0) > DRAWER_EDGE) return
    held = { id: event.pointerId ?? 1, x: event.clientX ?? 0, y: event.clientY ?? 0, opening: true }
  })
  node.addEventListener('pointerdown', (event) => {
    if (!node.open || !finger(event)) return
    held = {
      id: event.pointerId ?? 1,
      x: event.clientX ?? 0,
      y: event.clientY ?? 0,
      opening: false,
    }
  })
  const moved = (event) => {
    if (held === null || (event.pointerId ?? 1) !== held.id) return
    const dx = (event.clientX ?? held.x) - held.x
    const dy = (event.clientY ?? held.y) - held.y
    if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return
    if (held.opening ? dx < 0 : dx > 0) {
      reset()
      return
    }
    held.dx = dx
    held.active = true
    node.classList.add('is-swiping')
    if (!held.opening) {
      event.preventDefault()
      node.setPointerCapture?.(held.id)
    }
    if (held.opening && dx >= DRAWER_SWIPE) {
      reset()
      swallow = true
      setTimeout(() => {
        swallow = false
      }, 0)
      open()
    }
  }
  edge.addEventListener('pointermove', moved)
  node.addEventListener('pointermove', moved)
  const ended = (event) => {
    if (held === null || (event.pointerId ?? 1) !== held.id) return
    const current = held
    reset()
    if (current.opening || !current.active || (current.dx ?? 0) > -DRAWER_SWIPE) return
    swallow = true
    setTimeout(() => {
      swallow = false
    }, 0)
    close()
  }
  edge.addEventListener('pointerup', ended)
  edge.addEventListener('pointercancel', reset)
  node.addEventListener('pointerup', ended)
  node.addEventListener('pointercancel', reset)
}

/** One machine row, drawn from the same tile projection as the wide rail. */
function machineRow(ctx) {
  const row = el('a', { class: 'm-row drawer-machine' })
  const tile = el('span', { class: 'rail-tile', attrs: { 'aria-hidden': 'true' } })
  const mono = el('span', { class: 'rail-letter' })
  const badge = el('span', { class: 'rail-badge' })
  into(tile, mono, badge)
  const words = el('span', { class: 'm-words' })
  into(words, el('b'), el('span', { class: 'sub' }))
  into(row, tile, words)
  row.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.closeSheet()
    ctx.choose(row.dataset.place ?? 'here')
  })
  return row
}

/** One orchestrator under its machine's row: its letter and its name, opened on its conversation. */
function tadeRow(ctx) {
  const row = el('a', { class: 'm-row drawer-tade' })
  const tile = el('span', { class: 'rail-tile rail-tade', attrs: { 'aria-hidden': 'true' } })
  const open = into(el('span', { class: 'tade-open' }), icon('check'))
  into(
    row,
    into(tile, el('span', { class: 'rail-letter' })),
    el('span', { class: 'm-words' }),
    open,
  )
  row.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.closeSheet()
    ctx.talkOn(row.tadeTalk.place, row.tadeTalk.id)
  })
  return row
}

function tadeRowIn(row, one) {
  row.tadeTalk = one
  const [tile, words, open] = row.children
  open.hidden = !one.on
  tile.className = `rail-tile rail-tade tone-${one.tone}`
  tile.firstChild.dataset.drawn = one.mono
  textIn(words, one.name)
  if (row.title !== one.name) row.title = one.name
  classOn(row, 'on', one.on)
  if (row.getAttribute('href') !== one.href) row.setAttribute('href', one.href)
  if (one.on) row.setAttribute('aria-current', 'page')
  else row.removeAttribute('aria-current')
}

/**
 * A machine as the rail draws it, one box (`rail.js`'s `groupNode`): its row, the press for its
 * only orchestrator, and where it has several a row each under it.
 */
function machineNode(ctx) {
  const tades = el('div', { class: 'drawer-tades', attrs: { role: 'group' } })
  const press = talkPress(ctx, () => ctx.closeSheet())
  return into(el('div', { class: 'machine' }), machineRow(ctx), press, tades)
}

/** The phone's modal left drawer. `seat` moves the one screen nav, not a copy. */
export function phoneDrawerOf(ctx) {
  const node = el('dialog', {
    class: 'over phone-drawer',
    attrs: { id: 'phone-drawer', 'aria-label': 'Machines and screens' },
  })
  const head = el('div', { class: 'drawer-head' })
  const close = button('Close', {
    kind: 'bare sheet-close',
    icon: 'close',
    label: 'Close drawer',
    does: () => ctx.closeSheet(),
  })
  into(
    head,
    el('span', { class: 'brand', attrs: { 'aria-hidden': 'true' } }),
    el('h2', { text: 'Machines' }),
    close,
  )
  const rows = el('div', { class: 'm-rows drawer-machines' })
  const nav = el('div', { class: 'drawer-nav' })
  const terminalCount = el('span', { class: 'n terminal-count' })
  const terminalLink = el('a', { class: 'tab drawer-terminals' })
  terminalLink.hidden = true
  into(terminalLink, icon('terminal'), el('span', { text: 'Terminals' }), ' ', terminalCount)
  terminalLink.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.screen('terminals')
  })
  const foot = el('nav', {
    class: 'drawer-foot',
    attrs: { 'aria-label': 'Documents, usage and settings' },
  })
  for (const one of FOOT) {
    const link = el('a', { class: 'tab', attrs: { href: pathOf({ ...HOME, view: one.view }) } })
    foot.append(into(link, icon(one.icon), el('span', { text: one.word })))
  }
  // What scrolls ends above the phone's own bands (`phone.css`), with Close staying put over it.
  into(node, head, into(el('div', { class: 'drawer-body' }), rows, nav, foot))
  node.hidden = true
  sheetGestures(node, () => ctx.closeSheet(), { swipe: false })
  drawerGestures(
    node,
    () => ctx.openSheet(),
    () => ctx.closeSheet(),
  )
  for (const part of [nav, foot])
    part.addEventListener('click', (event) => {
      if (event.target?.closest?.('a') != null) ctx.closeSheet()
    })
  node.addEventListener('cancel', (event) => {
    event.preventDefault()
    ctx.closeSheet()
  })
  node.addEventListener('close', () => {
    if (!node.open) node.hidden = true
  })

  return {
    node,
    open() {
      node.hidden = false
      if (!node.open) node.showModal()
      ;(
        node.querySelector('.m-row.on') ??
        node.querySelector('.m-row') ??
        node.querySelector('.tab')
      )?.focus()
    },
    close() {
      if (node.open) node.close()
      node.hidden = true
    },
    /** The drawer's own screen links: always here, as the rail is always on the page. */
    screens(tabs) {
      if (tabs.parentNode !== nav) nav.append(tabs)
      if (terminalLink.parentNode !== tabs) tabs.append(terminalLink)
    },
    /** `view` the screen open now, lit at the foot where it is Usage or a setting. */
    update(tiles, view = '', disk, terminalView = { count: 0, shown: false }) {
      const open = terminalView.count ?? 0
      terminalLink.hidden = terminalView.shown !== true
      textIn(terminalCount, open > 0 ? String(open) : '')
      terminalCount.hidden = open <= 0
      const said = `Terminals${open > 0 ? ` ${open}` : ''}`
      if (terminalLink.getAttribute('aria-label') !== said)
        terminalLink.setAttribute('aria-label', said)
      const href = pathOf(shellList(ctx.place()))
      if (terminalLink.getAttribute('href') !== href) terminalLink.setAttribute('href', href)
      const on = terminalView.shown === true && view === 'terminals'
      classOn(terminalLink, 'on', on)
      if (on) terminalLink.setAttribute('aria-current', 'page')
      else terminalLink.removeAttribute('aria-current')
      const lit = [...foot.children].map((link, at) => [link, footOn(FOOT[at].view, view)])
      for (const [link, on] of lit) {
        classOn(link, 'on', on)
        if (on) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
      }
      keyed(
        rows,
        tiles,
        (one) => one.id,
        () => machineNode(ctx),
        (node, one) => {
          const [row, talk, tades] = node.children
          const its = one.tades ?? []
          classOn(node, 'on', one.on)
          talkPressIn(talk, one)
          tades.hidden = its.length === 0
          tades.setAttribute('aria-label', `Orchestrators on ${one.name}`)
          keyed(
            tades,
            its,
            (tade) => tade.id ?? 'own',
            () => tadeRow(ctx),
            tadeRowIn,
          )
          row.dataset.place = one.id
          const [tile, words] = row.children
          const [mono, badge] = tile.children
          tile.className = `rail-tile tone-${one.tone === null ? 'off' : one.tone}${one.edge ? ` edge-${one.edge}` : ''}`
          classOn(tile, 'on', one.on)
          classOn(tile, 'stale', one.state === 'stale')
          classOn(tile, 'down', one.state === 'down')
          mono.dataset.drawn = one.mono
          const count = one.need !== null && one.need > 0 && one.need <= 99 ? String(one.need) : ''
          badge.dataset.drawn = count
          badge.hidden = one.need === null || one.need <= 0
          classOn(badge, 'is-dot', count === '' && (one.need ?? 0) > 0)
          // Named by its visible words alone, the name then its line, disk included: no `aria-label`
          // over them, which axe's label-content-name-mismatch flagged however it was worded.
          const free = one.id === 'here' && disk ? [disk] : []
          const line = [...one.parts, ...free, ...one.rest]
          const said = [one.name, ...line].join(' · ')
          textIn(words.firstChild, one.name)
          partsIn(words.lastChild, line)
          classOn(row, 'on', one.on)
          if (row.getAttribute('href') !== one.href) row.setAttribute('href', one.href)
          row.removeAttribute('aria-label')
          if (row.title !== said) row.title = said
          if (one.on) row.setAttribute('aria-current', 'page')
          else row.removeAttribute('aria-current')
        },
      )
    },
  }
}
