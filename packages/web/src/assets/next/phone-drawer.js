// The drawer Tade's mark opens, at every size: machines, then the projects
// (a phone's top has no room for their tabs), then the screens — the rail's
// three and Settings (`frame.js`) — then the screens that are not settings
// (`MORE`). The machine pill opens rail.js's own sheet.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button, sheetGestures } from './make.js'
import { HOME, pathOf } from './place.js'
import { PLAIN_WORDS } from './plain.js'

/**
 * The screens that are not settings — a thing to do or to look at, never an
 * answer kept — so they are here rather than in Settings (settings redesign §3).
 */
export const MORE = [
  'usage',
  'schedules',
  'proposals',
  'templates',
  'evaluations',
  'skills',
  'branches',
]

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
  const projects = el('div', { class: 'drawer-projects' })
  const nav = el('div', { class: 'drawer-nav' })
  const more = el('nav', { class: 'drawer-more', attrs: { 'aria-label': 'More screens' } })
  for (const view of MORE) {
    const link = el('a', { text: PLAIN_WORDS[view].name })
    link.setAttribute('href', pathOf({ ...HOME, view }))
    more.append(link)
  }
  into(node, head, rows, projects, nav, more)
  node.hidden = true
  sheetGestures(node, () => ctx.closeSheet(), { swipe: false })
  drawerGestures(
    node,
    () => ctx.openSheet(),
    () => ctx.closeSheet(),
  )
  for (const part of [projects, nav, more])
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
    },
    /** The project tabs in the drawer on a phone, back in the top's `home` on wide screens. */
    seat(tabs, phone, home) {
      const parent = phone ? projects : home
      if (tabs.parentNode !== parent) parent.append(tabs)
    },
    /** `view` the screen open now, lit among the screens that are not settings. */
    update(tiles, view = '') {
      for (const [at, link] of [...more.children].entries()) {
        classOn(link, 'on', MORE[at] === view)
        if (MORE[at] === view) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
      }
      keyed(
        rows,
        tiles,
        (one) => one.id,
        () => machineRow(ctx),
        (row, one) => {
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
          textIn(words.firstChild, one.name)
          textIn(words.lastChild, one.line)
          classOn(row, 'on', one.on)
          if (row.getAttribute('href') !== one.href) row.setAttribute('href', one.href)
          if (row.getAttribute('aria-label') !== one.said) row.setAttribute('aria-label', one.said)
          if (row.title !== one.said) row.title = one.said
          if (one.on) row.setAttribute('aria-current', 'page')
          else row.removeAttribute('aria-current')
        },
      )
    },
  }
}
