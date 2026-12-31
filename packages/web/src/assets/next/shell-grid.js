// A terminal's lines as they are drawn: a row a line and a span a run of one
// paint, every value set as text and every colour through the CSSOM. Only the
// rows that changed are touched, so a selection in the others is kept.
//
// The panel is dark in both themes: what runs in it chose its colours for one.

import { el, into } from '../dom.js'
import { PEN, paintOf, runsOf } from '../full-cells.js'
import { safeLink } from '../full-grid.js'

/** Dim text in no colour of its own: 4.47:1 on this panel, so it is the panel's own dim instead. */
const DIM = paintOf({ ...PEN, dim: true }).ink

/** How near its end a reader is still at its end, in pixels. */
const NEAR = 24

export function gridOf(on) {
  const node = el('div', {
    class: 'term-box',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What the terminal shows' },
  })
  const inside = el('div', { class: 'term-in' })
  const rows = el('div', { class: 'term-rows' })
  const cursor = el('div', { class: 'term-cursor', attrs: { 'aria-hidden': 'true' } })
  into(inside, rows, cursor)
  into(node, inside)
  let cell = { width: 8, height: 18 }
  let follows = true
  let before = 0

  node.addEventListener('scroll', () => {
    follows = node.scrollHeight - node.scrollTop - node.clientHeight <= NEAR
    on.follows(follows)
    if (node.scrollTop < 300) on.back()
  })

  /** One cell's size, in this browser's face: read once a layout. */
  function measure() {
    const probe = el('span', { class: 'term-probe', text: 'M'.repeat(50) })
    rows.append(probe)
    const box = probe.getBoundingClientRect()
    probe.remove()
    const tall = Number.parseFloat(getComputedStyle(rows).lineHeight)
    if (box.width > 0 && tall > 0) cell = { width: box.width / 50, height: tall }
    return cell
  }

  const rowOf = (text) => {
    const row = el('div', { class: 'term-row' })
    rowIn(row, text)
    return row
  }
  function rowIn(row, text) {
    row.replaceChildren(...runsOf(text).map(spanOf))
    row.tadeText = text
  }
  function spanOf(run) {
    const link = run.link === null ? null : safeLink(run.link)
    const span =
      link === null
        ? el('span', { text: run.text })
        : el('a', {
            text: run.text,
            attrs: { href: link, target: '_blank', rel: 'noreferrer noopener' },
          })
    span.style.color = run.ink === DIM && run.ground === null ? 'var(--term-dim)' : run.ink
    if (run.ground !== null) span.style.backgroundColor = run.ground
    if (run.bold) span.style.fontWeight = '600'
    if (run.italic) span.style.fontStyle = 'italic'
    if (run.underline) span.style.textDecoration = 'underline'
    if (run.wide) span.className = 'term-wide'
    return span
  }

  const toEnd = () => {
    node.scrollTop = node.scrollHeight
  }

  return {
    node,
    measure,
    cell: () => cell,
    follows: () => follows,
    /** Draw what is held: `anew` where nothing on the page is any of it. */
    draw(held, changed) {
      const lines = held.lines()
      const first = held.first()
      if (changed === null || changed.anew) {
        rows.replaceChildren(...lines.map(rowOf))
        if (changed?.anew) follows = true
      } else {
        // What was let go of at the top, without the view moving under a reader.
        const gone = Math.min(rows.childElementCount, Math.max(0, first - before))
        if (gone > 0) {
          const was = node.scrollTop
          for (let n = 0; n < gone; n++) rows.firstElementChild.remove()
          if (!follows) node.scrollTop = Math.max(0, was - gone * cell.height)
        }
        while (rows.childElementCount > lines.length) rows.lastElementChild.remove()
        for (const at of changed.touched) {
          const row = rows.children[at - first]
          if (row !== undefined && row.tadeText !== lines[at - first]) rowIn(row, lines[at - first])
        }
        for (let n = rows.childElementCount; n < lines.length; n++) rows.append(rowOf(lines[n]))
      }
      before = first
      const frame = held.frame()
      const { line, column } = frame.cursor
      cursor.style.top = `${(line - first) * cell.height}px`
      cursor.style.left = `${column * cell.width}px`
      cursor.style.width = `${cell.width}px`
      cursor.style.height = `${cell.height}px`
      cursor.hidden = line < first
      inside.style.minWidth = `${Math.ceil(frame.cols * cell.width)}px`
      if (follows) toEnd()
    },
    /** Lines put before the others: what is being read stays where it is. */
    back(held, n) {
      if (n === 0) return
      const was = node.scrollTop
      rows.prepend(...held.lines().slice(0, n).map(rowOf))
      before = held.first()
      const { line } = held.frame().cursor
      cursor.style.top = `${(line - before) * cell.height}px`
      node.scrollTop = was + n * cell.height
    },
    /** The newest line, and stay there. */
    end() {
      follows = true
      toEnd()
      on.follows(true)
    },
    clear() {
      rows.replaceChildren()
      cursor.hidden = true
      follows = true
      before = 0
    },
    label: (words) => node.setAttribute('aria-label', words),
  }
}
