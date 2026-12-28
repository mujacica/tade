// What came of a press handed to Tade (`hand.js`), said where it was pressed:
// sending, taken, refused, and the start of Tade's answer, with the way to the
// rest of it in the conversation. Drawn again on every paint, so it follows.

import { classOn, el, into, textIn } from '../dom.js'
import { handedAt, handedFrom, handTo } from './hand.js'
import { button } from './make.js'

/** `update(place)`: the key the press was handed from; null draws nothing. */
export function handLineOf(ctx) {
  const node = el('div', { class: 'hand-line', attrs: { role: 'status' } })
  const said = el('p', { class: 'hand-said' })
  const open = button('Open the conversation', {
    kind: 'bare hand-open',
    does: () => ctx.screen('tade'),
  })
  into(node, said, open)
  node.hidden = true
  return {
    node,
    update(place) {
      const is = place === null ? null : handedAt(place)
      node.hidden = is === null
      if (is === null) return
      textIn(said, is.said)
      classOn(said, 'is-bad', !is.ok)
      open.hidden = !is.open
    },
  }
}

/**
 * A button that hands one thing to Tade, with what came of it under it. `words()`
 * is the message, asked at the press; `place` what it is remembered by.
 */
export function handButtonOf(ctx, label, opts = {}) {
  const node = el('div', { class: 'hand-ask' })
  const line = handLineOf(ctx)
  let place = null
  let words = () => ''
  let project = null
  const press = button(label, {
    kind: opts.kind ?? '',
    does: () => {
      if (place === null) return
      const got = handTo(words(), project)
      handedFrom(place, got.key)
      if (got.key === null) textIn(nope, got.said)
      ctx.paint()
    },
  })
  const nope = el('p', { class: 'hand-said is-bad' })
  into(node, press, line.node, nope)
  return {
    node,
    /** What it is about now: its place, its message, and its project. Null hides it. */
    update(at, message = () => '', about = null) {
      place = at
      project = about
      words = message
      node.hidden = at === null
      line.update(at)
      nope.hidden = nope.textContent === '' || !line.node.hidden
    },
  }
}
