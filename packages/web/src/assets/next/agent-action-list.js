// One action list: anchored at a desk, a modal sheet on a phone. Not in the
// first visit's imports (`pane-later.js`). The list is not the dialog for an
// action that needs more input; picking that action closes it first.

import { el, into, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { button } from './make.js'

const EDGE = 8
const GAP = 4
const PHONE = '(max-width: 720px)'

/** Fit below where possible; otherwise use the roomier side and scroll there. */
export function positionOf(anchor, width, height, viewport) {
  const bottom = Math.max(EDGE, anchor.bottom + GAP)
  const top = Math.min(viewport.height - EDGE, anchor.top - GAP)
  const below = viewport.height - EDGE - bottom
  const above = top - EDGE
  const flip = height > below && above > below
  const maxHeight = Math.max(0, flip ? above : below)
  return {
    left: Math.max(EDGE, Math.min(anchor.right - width, viewport.width - EDGE - width)),
    top: flip ? top - Math.min(height, maxHeight) : Math.min(bottom, viewport.height - EDGE),
    maxHeight,
  }
}

/** One of several choices says whether it is the one (`on`); a disabled item is still readable with the arrow keys, including why it is off. */
function actionRow(
  { label, glyph, face, title, value, on, off, danger, href, out, save, pick },
  close,
) {
  const note = [value, off].filter(Boolean).join(' · ')
  const line = el(href && !off ? 'a' : 'button', {
    class: `action-row${danger ? ' is-danger' : ''}`,
    attrs: {
      role: on === undefined ? 'menuitem' : 'menuitemradio',
      'aria-checked': on,
      tabindex: '-1',
      ...(href && !off ? { href } : { type: 'button' }),
      ...(href && !off && out ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
      ...(href && !off && save ? { download: save } : {}),
      ...(off ? { 'aria-disabled': 'true' } : {}),
      title: title ?? (note || undefined),
    },
  })
  into(line, face ?? icon(glyph), el('span', { class: 'action-label', text: label }))
  if (note) into(line, el('span', { class: 'action-value', text: note }))
  line.addEventListener('click', () => {
    if (off) return
    close()
    pick?.()
  })
  return line
}

export function actionList(words = 'Agent actions') {
  const node = el('dialog', { class: 'agent-actions', attrs: { 'aria-label': words } })
  const label = el('span', { class: 'action-title' })
  const head = into(
    el('div', { class: 'action-head' }),
    label,
    button('', { kind: 'bare', label: 'Close menu', icon: 'close', does: () => close() }),
  )
  const status = el('p', { class: 'action-status', attrs: { role: 'status' } })
  const list = el('div', { attrs: { role: 'menu', tabindex: '-1' } })
  into(node, head, status, list)
  let anchor = null
  let first = true
  let items = []

  function place() {
    if (node.classList.contains('is-sheet')) return
    const { clientWidth: width, clientHeight: height } = document.documentElement
    const at = positionOf(anchor.getBoundingClientRect(), node.offsetWidth, node.scrollHeight + 2, {
      width,
      height,
    })
    node.style.setProperty('left', `${at.left}px`)
    node.style.setProperty('top', `${at.top}px`)
    node.style.setProperty('max-height', `${at.maxHeight}px`)
  }

  function close(restore = true) {
    if (!node.open) return
    const from = anchor
    anchor = null
    node.close()
    node.remove()
    from.setAttribute('aria-expanded', 'false')
    if (restore && from.isConnected) from.focus({ preventScroll: true })
    document.removeEventListener('click', outside, true)
    document.removeEventListener('scroll', scrolled, true)
    globalThis.removeEventListener?.('resize', resized)
  }

  function outside(event) {
    if (!node.contains(event.target) && !anchor.contains(event.target))
      close(node.contains(document.activeElement) || document.activeElement === document.body)
  }

  function scrolled(event) {
    // Only what moves its press: a conversation going on beside it scrolls by itself.
    if (event.target.contains(anchor) && !node.classList.contains('is-sheet')) close(false)
  }

  function resized() {
    close()
  }

  node.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  node.addEventListener('click', (event) => {
    // On a native modal the backdrop's clicks are retargeted to the dialog.
    if (event.target !== node || !node.classList.contains('is-sheet')) return
    const box = node.getBoundingClientRect()
    if (event.clientY < box.top) close()
  })
  node.addEventListener('keydown', (event) => {
    const { key } = event
    if (key === 'Escape' || key === 'Tab') {
      if (key === 'Escape') event.preventDefault()
      close()
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      event.preventDefault()
      const here = items.indexOf(document.activeElement)
      const last = items.length - 1
      if (key === 'Home') items[0]?.focus()
      else if (key === 'End') items[last]?.focus()
      else if (key === 'ArrowDown') items[here === last ? 0 : here + 1]?.focus()
      else items[here <= 0 ? last : here - 1]?.focus()
    } else if (key === ' ' && event.target.tagName === 'A') {
      event.preventDefault()
      event.target.click()
    }
    event.stopPropagation()
  })

  return {
    close,
    get anchor() {
      return anchor
    },
    open(from, name, edge) {
      const toggle = node.open && anchor === from
      close(toggle)
      if (toggle || !from?.isConnected) return false
      anchor = from
      first = edge !== 'last'
      const sheet = globalThis.matchMedia?.(PHONE)?.matches === true
      node.classList.toggle('is-sheet', sheet)
      textIn(label, name)
      list.setAttribute('aria-label', `Actions for ${name}`)
      textIn(status, 'Asking the machine…')
      status.hidden = false
      list.replaceChildren()
      items = []
      document.body.append(node)
      from.setAttribute('aria-expanded', 'true')
      if (sheet) {
        node.removeAttribute('style')
        node.showModal()
      } else node.show()
      place()
      list.focus({ preventScroll: true })
      document.addEventListener('click', outside, true)
      document.addEventListener('scroll', scrolled, true)
      globalThis.addEventListener?.('resize', resized)
      return true
    },
    draw(groups, words = '') {
      if (!node.open) return
      items = []
      const sections = groups.map((group) => {
        const rows = group.map((one) => actionRow(one, close))
        items.push(...rows)
        return into(el('div', { class: 'action-group', attrs: { role: 'group' } }), ...rows)
      })
      list.replaceChildren(...sections)
      textIn(status, words)
      status.hidden = words === ''
      place()
      const selected = items.at(first ? 0 : -1) ?? list
      selected.focus()
    },
  }
}
