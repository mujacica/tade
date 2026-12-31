// What a message is drawn from, in a channel and in a thread alike: whose face, its words with the
// names it asked, what went with it, and a long one folded. Read with the Threads place.

import { wordsIn } from '../conversation.js'
import { classOn, el, into } from '../dom.js'
import { button } from './make.js'
import { filesIn } from './talk-row.js'
import { isLong, mentionsIn } from './threads.js'

/** A node's own child with a class, never a grandchild's. */
const childOf = (node, klass) =>
  [...node.children].find((one) => one.classList.contains(klass)) ?? null

/** `fromSlack`, once it is read (`slack-markdown.js`): until then a message is its words as written. */
let slack = null

/** How Slack's words are read, read with the screen; `drawn` paints again once it is here. */
export function slackRead(ctx, drawn) {
  if (slack !== null) return
  slack = (words) => words
  import('../slack-markdown.js').then(
    (one) => {
      slack = one.fromSlack
      drawn()
    },
    (err) => ctx.announce(`Messages are shown as written: ${err?.message ?? err}`),
  )
}

/** Whose words these are: an orchestrator's letter on its colour, Tade's mark, or a first letter. */
export function faceOf({ by, author, owner }, small = false) {
  const klass = owner ? `tone-${owner.tone} is-owner` : `is-${by}`
  const tades = !owner && (by === 'orchestrator' || by === 'tade')
  return el('span', {
    class: `th-av ${klass}${small ? ' is-small' : ''}`,
    text: owner?.letter ?? (tades ? '' : (author[0] ?? '?').toUpperCase()),
    attrs: { 'aria-hidden': 'true' },
  })
}

/** Who a face is by their id: an orchestrator, or an agent. */
export const facedBy = (one, owners) => ({
  by: one.id.includes('/') ? 'agent' : 'orchestrator',
  author: one.name,
  owner: owners?.get(one.id),
})

/** Somebody's words as typed, with each name in them that was asked lit; markdown where it is not theirs. */
export function saidIn(node, says, { markdown, names = [] }) {
  const asked = names.map((one) => one.toLowerCase())
  const lit = markdown
    ? []
    : mentionsIn(says).filter((one) => asked.includes(one.name.toLowerCase()))
  wordsIn(node, { words: markdown ? slack(says) : says }, markdown)
  if (lit.length === 0 || node.querySelector('.th-at') !== null) return
  const pieces = []
  let from = 0
  for (const one of lit) {
    const text = says.slice(one.from, one.from + one.length)
    pieces.push(says.slice(from, one.from), el('b', { class: 'th-at', text }))
    from = one.from + one.length
  }
  node.replaceChildren(...pieces, says.slice(from))
}

/** One piece of a message in its own box: its words, then its pictures and files. */
export function pieceIn(box, { says, files = [], markdown, names, quiet = false }) {
  let body = childOf(box, 'th-says')
  if (body === null) {
    body = el('div', { class: 'th-says' })
    box.prepend(body)
  }
  saidIn(body, says ?? '', { markdown, names })
  let shelf = childOf(box, 'th-files')
  if (files.length === 0) shelf?.remove()
  else {
    if (shelf === null) {
      shelf = el('span', { class: 'files th-files' })
      body.after(shelf)
    }
    filesIn(
      shelf,
      files.map((one) => ({ ...one, src: `/api/talk/file/${one.id}`, link: true })),
    )
  }
  classOn(box, 'quiet', quiet)
  return body
}

/**
 * A very long message folded to its first screenful with Show more, which opens all of it — never
 * cut: every word is in the page (`THREAD_LINE_WORDS`), and opened stays open while it is.
 */
export function foldLong(box, body, says) {
  let more = childOf(box, 'th-more')
  if (!isLong(says)) {
    more?.remove()
    classOn(body, 'is-folded', false)
    return
  }
  if (more === null) {
    more = button('Show more', {
      kind: 'quiet th-more',
      does: () => {
        const open = !box.classList.contains('is-open')
        classOn(box, 'is-open', open)
        more.querySelector('.btn-words').textContent = open ? 'Show less' : 'Show more'
        classOn(body, 'is-folded', !open)
      },
    })
    into(box, more)
  }
  classOn(body, 'is-folded', !box.classList.contains('is-open'))
}

/** A list kept at its newest until somebody scrolls up, then `↓ N new` over its foot; `grows`, what is in it. */
export function endOf(node, ...grows) {
  const newer = button('', { kind: 'th-newer', does: () => end() })
  newer.hidden = true
  let at = true
  let seen
  const end = () => {
    node.scrollTop = node.scrollHeight
    at = true
    newer.hidden = true
  }
  let top = 0
  node.addEventListener('scroll', () => {
    const foot = node.scrollHeight - node.scrollTop - node.clientHeight < 40
    // Only going up leaves it: what is under it grew, or its box did, and nobody moved.
    if (foot) at = true
    else if (node.scrollTop < top) at = false
    top = node.scrollTop
    if (at) newer.hidden = true
  })
  // Its sheet, a font, a picture or the box under it changes how tall it is after it was drawn.
  if (typeof globalThis.ResizeObserver === 'function') {
    const again = new globalThis.ResizeObserver(() => {
      if (at) node.scrollTop = node.scrollHeight
    })
    for (const one of [node, ...grows]) again.observe(one)
  }
  return {
    newer,
    /** Whether its newest is what is on the screen. */
    at: () => at,
    /** Another one's list: at its newest again. */
    reset() {
      at = true
      seen = undefined
    },
    /** What is in it now, drawn, by key: new is what came after the last one that was seen. */
    drawn(keys) {
      if (at) {
        node.scrollTop = node.scrollHeight
        seen = keys.at(-1)
        newer.hidden = true
        return
      }
      const from = keys.indexOf(seen)
      const fresh = from === -1 ? 0 : keys.length - 1 - from
      newer.hidden = fresh === 0
      if (fresh > 0) newer.querySelector('.btn-words').textContent = `↓ ${fresh} new`
    },
  }
}
