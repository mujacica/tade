// The phone's Machines sheet, opened by the machine pill (`rail.js`'s `pillOf`): the
// Inbox, then each machine on the rail. Read the first time it opens (`boot.js`), never
// with the first visit, which draws only the pill.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { inboxGroupOf, needCount, thereRows } from './inbox.js'
import { sheetGestures } from './make.js'
import {
  chosenOf,
  drawnIn,
  HERE,
  inboxFace,
  monogramOf,
  partsIn,
  placesIn,
  statusIn,
  tileIn,
} from './rail.js'

/**
 * The Inbox face the sheet draws, from the same rows and waiting fold as the
 * rail. Keeping the projection here means the sheet has no second count rule
 * and needs no extra wiring in the page's boot module.
 */
export function sheetFace(ctx) {
  // Boot hands the sheet the same held projection as the rail and the card.
  const held = ctx.inboxHeld?.()
  if (held != null) return inboxFace(held.face(held.need()), held.groups())
  const store = ctx.store?.() ?? {}
  const places = placesIn(store.places)
  const rows = [...(ctx.rows?.() ?? []), ...thereRows(places, (key) => key, monogramOf)]
  const total = needCount(rows)
  const waiting = Array.isArray(store.inbox?.waiting) ? store.inbox.waiting : null
  const people = (waiting ?? []).filter((one) => one.owner === 'person')
  const unseen =
    waiting === null
      ? total
      : people.filter((one) => !one.seen).length + Math.max(0, total - people.length)
  const tade = (waiting ?? []).filter((one) => one.owner === 'orchestrator').length
  const groups = rows.map((row) => ({ group: inboxGroupOf(row) })).filter((one) => one.group)
  return inboxFace({ total, unseen: Math.min(total, unseen), tade }, groups)
}

/** Whether the sheet's Inbox row is the screen already on show. */
export function sheetOnInbox(ctx) {
  const places = placesIn(ctx.store?.()?.places)
  return (
    ctx.place?.().view === 'you' && chosenOf(globalThis.location?.search ?? '', places) === HERE
  )
}

/** The phone's sheet: the Inbox first, then the rail's machines, one row each. */
export function sheetOf(ctx) {
  const node = el('dialog', {
    class: 'over places-sheet',
    attrs: { 'aria-label': 'Machines' },
  })
  const head = el('h2', { text: 'Machines' })
  const inboxRow = el('a', { class: 'm-row inbox-row', attrs: { href: '/' } })
  const inboxTile = el('span', { class: 'rail-tile rail-inbox', attrs: { 'aria-hidden': 'true' } })
  const inboxCount = el('span', { class: 'rail-letter' })
  const inboxStatus = el('span', { class: 'rail-status' })
  into(inboxTile, el('span', { class: 'rail-tip', text: 'Inbox' }), ' ', inboxCount, inboxStatus)
  const inboxWords = el('span', { class: 'm-words' })
  into(inboxWords, el('b', { text: 'Inbox' }), el('span', { class: 'sub' }))
  into(inboxRow, inboxTile, inboxWords)
  const rows = el('div', { class: 'm-rows' })
  into(node, head, inboxRow, rows)
  node.hidden = true
  inboxRow.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.closeSheet()
    ctx.inbox()
  })
  sheetGestures(node, () => ctx.closeSheet())
  node.addEventListener('close', () => {
    if (!node.open) node.hidden = true
  })

  function inboxIn(face, on) {
    inboxRow.hidden = face === null
    if (face === null) return
    drawnIn(inboxCount, face.label)
    statusIn(inboxStatus, face.tip ?? '', face.tipTone ?? null)
    for (const one of [...inboxTile.classList])
      if (one.startsWith('mood-') || one.startsWith('edge-')) inboxTile.classList.remove(one)
    inboxTile.classList.add(`mood-${face.mood}`)
    if (face.edge) inboxTile.classList.add(`edge-${face.edge}`)
    partsIn(inboxWords.lastChild, face.line.split(' · '))
    classOn(inboxRow, 'on', on)
    if (inboxRow.title !== face.said) inboxRow.title = face.said
    if (on) inboxRow.setAttribute('aria-current', 'page')
    else inboxRow.removeAttribute('aria-current')
  }

  return {
    node,
    open() {
      node.hidden = false
      if (!node.open) node.showModal()
      ;(node.querySelector('.m-row.on') ?? rows.querySelector('.m-row'))?.focus()
    },
    close() {
      if (node.open) node.close()
      node.hidden = true
    },
    update(tilesNow, face = undefined, onInbox = undefined) {
      keyed(
        rows,
        tilesNow,
        (one) => one.id,
        () => {
          const row = el('a', { class: 'm-row' })
          const tile = el('span', { class: 'rail-tile', attrs: { 'aria-hidden': 'true' } })
          into(tile, el('span'), el('span', { class: 'rail-badge' }))
          const words = el('span', { class: 'm-words' })
          into(words, el('b'), el('span', { class: 'sub' }))
          into(row, tile, words)
          row.addEventListener('click', (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            ctx.closeSheet()
            ctx.choose(row.dataset.place ?? HERE)
          })
          return row
        },
        (row, one) => {
          row.dataset.place = one.id
          const [tile, words] = row.children
          tileIn(tile, one)
          tile.removeAttribute('href')
          tile.removeAttribute('title')
          tile.removeAttribute('aria-label')
          textIn(words.firstChild, one.name)
          partsIn(words.lastChild, [...one.parts, ...one.rest])
          const said = `${one.name} · ${one.line}`
          if (row.title !== said) row.title = said
          classOn(row, 'on', one.on)
          if (row.getAttribute('href') !== one.href) row.setAttribute('href', one.href)
          if (one.on) row.setAttribute('aria-current', 'page')
          else row.removeAttribute('aria-current')
        },
      )
      inboxIn(
        face === undefined ? sheetFace(ctx) : face,
        onInbox === undefined ? sheetOnInbox(ctx) : onInbox,
      )
    },
  }
}
