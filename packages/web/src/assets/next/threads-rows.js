// The rows the Threads place lists threads by, and the mark of whose one is. Read with the
// place (`threads-screen.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { markIn as stateIn, markOf as stateOf } from './make.js'

/** An orchestrator's letter on its colour, first in `parent`; none where nothing says whose. */
export function markIn(parent, owner) {
  const first = parent.firstChild
  const had = first?.classList?.contains('th-own') ? first : null
  if (!owner) return void had?.remove()
  const mark = had ?? el('span', { attrs: { 'aria-hidden': 'true' } })
  if (!had) parent.prepend(mark)
  const klass = `th-own tone-${owner.tone}${owner.gone ? ' is-gone' : ''}`
  if (mark.className !== klass) mark.className = klass
  textIn(mark, owner.letter)
}

/**
 * A head's one quiet line: its agent's state as the agent rows draw it — their mark, turning while
 * it works — and its word, then `words`; `words` alone where there is no `state`. One line, never
 * wrapped: `threads.css` ellipsises it.
 */
export function metaIn(node, state, words) {
  let [mark, word, rest] = node.children
  if (node.children.length !== 3 || !mark.classList.contains('mk')) {
    mark = stateOf('off')
    mark.setAttribute('aria-hidden', 'true')
    word = el('b', { class: 'th-st' })
    rest = el('span')
    node.replaceChildren(mark, word, rest)
  }
  mark.hidden = word.hidden = !state
  if (state) {
    stateIn(mark, state.group)
    mark.setAttribute('aria-hidden', 'true')
    word.dataset.tone = state.tone
  } else for (const one of mark.children) textIn(one, '')
  textIn(word, state?.said ?? '')
  textIn(rest, state && words ? ` · ${words}` : (words ?? ''))
  // Said whole on a hover or a long press: the line is ellipsised where it has no room.
  const whole = [state?.said, words].filter(Boolean).join(' · ')
  if (node.title !== whole) node.title = whole
}

/** A link whose address is written only when it changed. */
export const hrefIn = (link, href) =>
  link.getAttribute('href') !== href && link.setAttribute('href', href)

/** What a column says with nothing in it: a mark, why, and the one thing to do there. */
export function emptyOf(glyph) {
  const head = el('b')
  const sub = el('p', { class: 'quiet' })
  const node = into(
    el('div', { class: 'th-none' }),
    el('span', { class: 'th-g', text: glyph }),
    head,
    sub,
  )
  return {
    node,
    say(on, said, under = '') {
      node.hidden = !on
      textIn(head, said)
      textIn(sub, under)
    },
  }
}

/** One row of a list: unread dot, title and when; who spoke last and what; then its facts. */
export function rowNode(full) {
  const link = el('a', { class: 'th-row' })
  const top = into(el('span', { class: 'th-r1' }), el('b'), el('span', { class: 'th-age' }))
  into(link, top)
  if (full)
    into(
      link,
      into(el('span', { class: 'th-r2' }), el('span', { class: 'th-who' }), el('span')),
      el('span', { class: 'th-r3' }),
    )
  return into(el('li'), link)
}

/** That row's words, and `owner`'s mark where the list mixes several orchestrators' threads. */
export function rowFill(item, facts, href, on, owner = null) {
  const link = item.firstChild
  const top = link.firstChild
  markIn(top, owner)
  textIn(top.querySelector('b'), facts.title)
  textIn(top.lastChild, facts.age)
  hrefIn(link, href)
  if (link.title !== facts.tip) link.title = facts.tip
  classOn(link, 'on', on)
  classOn(link, 'is-loud', facts.loud)
  classOn(link, 'is-muted', facts.muted)
  link.toggleAttribute('aria-current', on)
  const [, second, third] = link.children
  if (second === undefined) return
  textIn(second.firstChild, facts.who ? `${facts.who}:` : '')
  textIn(second.lastChild, facts.says)
  keyed(
    third,
    facts.meta,
    (one) => one.said,
    // Its agent's state with the agent rows' own mark, turning while it works; the rest in words.
    (one) =>
      one.group ? into(el('span', { class: 'th-st' }), stateOf(one.group), el('b')) : el('span'),
    (span, one) => {
      span.dataset.tone = one.tone
      if (!one.group) {
        textIn(span, one.said)
        classOn(span, 'is-live', one.live === true)
        return
      }
      stateIn(span.firstChild, one.group)
      span.firstChild.setAttribute('aria-hidden', 'true')
      textIn(span.lastChild, one.said)
    },
  )
}
