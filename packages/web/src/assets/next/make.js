// The small things every part of the Desk is made of: an icon, a mark, a
// button, and a button that asks once more before it does something final.

import { el, into, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { MARK_WORDS } from './folds.js'

/** A state's mark: a shape, its colour, and its word for whoever cannot see either. */
export function markOf(group) {
  const node = el('span', { class: 'mk' })
  into(node, el('span', { class: 'sr-only' }))
  markIn(node, group)
  return node
}

/** The same mark, now for another state. */
export function markIn(node, group) {
  const want = `mk mk-${group}`
  if (node.className !== want) node.className = want
  textIn(node.firstChild, MARK_WORDS[group] ?? '')
}

/**
 * A screen's own title as the page's one top heading where nothing beside it is
 * (`alone`): a phone hides the list, and the list's title with it.
 */
export function topHeading(node, alone) {
  if (alone) node.setAttribute('aria-level', '1')
  else node.removeAttribute('aria-level')
}

/** A button with words, and a key beside them where one does the same. */
export function button(words, opts = {}) {
  const node = el('button', {
    class: `btn ${opts.kind ?? ''}`.trim(),
    attrs: { type: 'button', 'aria-label': opts.label },
  })
  if (opts.icon !== undefined) node.append(icon(opts.icon))
  into(node, el('span', { class: 'btn-words', text: words }))
  if (opts.key !== undefined) into(node, kbd(opts.key))
  if (opts.does !== undefined) node.addEventListener('click', opts.does)
  return node
}

/** A key, drawn as one. */
export const kbd = (key) => el('kbd', { text: key, attrs: { 'aria-hidden': 'true' } })

/** How long a press that asks once more stays asked. */
const SURE_MS = 5_000

/** A button that does something final: the first press asks, the second does it. */
export function sureButton(words, does, opts = {}) {
  let timer = null
  const node = button(words, opts)
  const label = node.querySelector('.btn-words')
  const back = () => {
    clearTimeout(timer)
    timer = null
    node.classList.remove('is-asked')
    textIn(label, words)
  }
  node.addEventListener('click', () => {
    if (timer !== null) {
      back()
      does()
      return
    }
    node.classList.add('is-asked')
    opts.asked?.()
    textIn(label, opts.sure ?? `${words}? Press again`)
    timer = setTimeout(back, SURE_MS)
  })
  return node
}

/** Text that folds when it is long, with a press that shows all of it. */
export function foldable(klass, most = 420) {
  const node = el('div', { class: 'fold' })
  const body = el('p', { class: `fold-text ${klass}` })
  const more = el('button', { class: 'more', attrs: { type: 'button', 'aria-expanded': 'false' } })
  into(node, body, more)
  let open = false
  let long = false
  const draw = () => {
    body.classList.toggle('is-folded', long && !open)
    more.hidden = !long
    textIn(more, open ? 'Show less' : 'Show all')
    more.setAttribute('aria-expanded', open ? 'true' : 'false')
  }
  more.addEventListener('click', () => {
    open = !open
    draw()
  })
  return {
    node,
    body,
    /** Say it. The same words again change nothing, so an open fold stays open. */
    say(words, put = textIn) {
      put(body, words)
      long = words.length > most
      draw()
    },
  }
}
