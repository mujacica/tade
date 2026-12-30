// The window's ⇄ on an Agents or SMART QUEUE row (`view/rows.ts`'s `CLASH`): worn after the
// name where the conflict forecast says its work would collide with another's, in the TUI's
// violet. Its detail — which agent, which files (`clashOf`) — is its `title` under a pointer,
// and a press on it (a tap on a phone) opens it as a line under the row without opening the
// agent. Read with the first row that wears one (`agents.js`), sheet and all: most pages never
// draw a ⇄, so neither is on the first visit.

import { el, textIn } from '../dom.js'
import { sheetRead } from './pane-later.js'

export const CLASH = '⇄'

/**
 * What a task's work would collide with, as the window's plan box says it (`clashSays`):
 * `⇄ mailer · src/charge.ts` — each other task by its last part, then the files; '' for none.
 */
export function clashOf(task) {
  const all = task?.conflicts ?? []
  if (all.length === 0) return ''
  const withs = [...new Set(all.map((one) => one.with.split('/').at(-1) ?? one.with))]
  const files = [...new Set(all.flatMap((one) => one.files))]
  return `${CLASH} ${withs.join(', ')} · ${files.join(', ')}`
}

/**
 * The mark, after the row's name in its first line (`top`), and the line under the row it opens:
 * made the first time the row wears one, and kept on the row as `tadeClash` after.
 */
function partsOf(item, top) {
  if (item.tadeClash) return item.tadeClash
  const mark = el('span', { class: 'clash', attrs: { role: 'button', tabindex: '0' } })
  const said = el('p', { class: 'clash-said' })
  said.hidden = true
  const flip = (event) => {
    event.preventDefault()
    event.stopPropagation()
    said.hidden = !said.hidden
    mark.setAttribute('aria-expanded', String(!said.hidden))
  }
  mark.addEventListener('click', flip)
  mark.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') flip(event)
  })
  // After the name, as the TUI draws it: the row's first <b> (`agents.js`'s `.ag-1`, `.qi-1`).
  top.querySelector('b').after(mark)
  item.append(said)
  item.tadeClash = { mark, said }
  return item.tadeClash
}

/** The mark and its line for a task's `conflicts`; hidden where it has none. */
export function clashIn(item, top, task) {
  const clash = clashOf(task)
  const { mark, said } = partsOf(item, top)
  mark.hidden = clash === ''
  textIn(mark, clash === '' ? '' : CLASH)
  textIn(said, clash)
  if (clash === '') {
    said.hidden = true
    mark.removeAttribute('title')
    mark.removeAttribute('aria-label')
    return
  }
  void sheetRead('clash-sheet', 'clash.css').catch(() => {})
  const words = `Would collide: ${clash.slice(2)}`
  mark.setAttribute('title', words)
  mark.setAttribute('aria-label', words)
  mark.setAttribute('aria-expanded', String(!said.hidden))
}
