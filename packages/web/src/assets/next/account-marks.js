// An account's own mark: a letter on its colour, the same wherever a page names it —
// Projects, Accounts, Groups — so which account is which is seen before it is read. Its name
// is always beside it, since a colour alone tells nobody anything (`rail.js`'s `badgesOf`).
// And the short lists those pages say what runs where with, one thing a line.

import { el, into } from '../dom.js'
import { HOME, pathOf } from './place.js'
import { badgesOf } from './rail.js'

/** Each account's first letter and its own tone, by name. Sorted first, so no page's order changes a colour. */
export function marksOf(names) {
  const all = [...new Set(names)].sort()
  const badges = badgesOf(all.map((name) => ({ id: name, name })))
  return new Map(
    all.map((name, at) => [
      name,
      { letter: name.slice(0, 1).toUpperCase(), tone: badges[at].tone },
    ]),
  )
}

/** The mark itself: decoration beside the name, so a screen reader is not told a letter. */
export const markNode = (mark) =>
  el('span', {
    class: `acct-mark tone-${mark.tone}`,
    text: mark.letter,
    attrs: { 'aria-hidden': 'true' },
  })

/** One line of a list: its mark or a dot, what it is, and what is said of it. */
function itemNode(one) {
  const words = one.to ? el('a', { text: one.words }) : el('span', { text: one.words })
  if (one.to) words.setAttribute('href', pathOf({ ...HOME, view: one.to.page, at: one.to.at }))
  return into(
    el('li', { class: one.tone ? `is-${one.tone}` : '' }),
    one.mark
      ? markNode(one.mark)
      : el('span', { class: 'acct-dot', attrs: { 'aria-hidden': 'true' } }),
    into(el('span'), words, one.note ? el('span', { class: 'quiet', text: ` ${one.note}` }) : ''),
  )
}

/** `lists`: `{ name, items }` each, drawn in `box` as a name over its lines. */
export function listsIn(box, lists) {
  const is = JSON.stringify(lists)
  box.hidden = lists.length === 0
  if (box.tadeIs === is) return
  box.tadeIs = is
  box.replaceChildren(
    ...lists.map((one) =>
      into(
        el('div', { class: 'acct-list' }),
        el('p', { class: 'acct-name', text: one.name }),
        into(el('ul', { attrs: { 'aria-label': one.name } }), ...one.items.map(itemNode)),
      ),
    ),
  )
}
