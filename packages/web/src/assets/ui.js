// What a press came to, said in the one node it already has.
//
// Text goes in through `textContent`; nothing here builds markup.

import { el, into, textIn } from './dom.js'

/**
 * A status line that is Tade's sentence when a press worked and a problem when
 * it did not: the one node every press already has, so no screen grows a
 * second one. `trouble` is `troubleOf`'s answer, null for a success.
 */
export function answerIn(node, said, trouble) {
  node.classList.toggle('ui-problem', trouble !== null)
  node.classList.toggle('is-inline', trouble !== null)
  if (trouble === null) {
    textIn(node, said)
    return
  }
  const words = el('span', { class: 'ui-problem-words' })
  into(words, el('strong', { text: trouble.title }), el('span', { text: trouble.fix }))
  node.replaceChildren(words)
}
