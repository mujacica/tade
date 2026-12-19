// The pane with nothing open, as the window's empty pane: Tade's mark,
// moving slowly, and — on a machine, never on the Inbox — the two ways to
// start something there, + New agent and Open project. Never a dashboard of
// counters: what needs you is the Inbox's, and a machine's figures are its own
// screen's (`machine-screen.js`), which also borrows the parts below.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { HOME, pathOf } from './place.js'

/** A part of a screen: a heading, and what is under it. */
export function partOf(title) {
  const node = el('section', { class: 'sec machine-part' })
  const head = el('header')
  head.append(el('h3', { text: title }))
  const body = el('div', { class: 'machine-body' })
  return { node: into(node, head, body), head, body }
}

/** Facts as a list of names and words. */
export function factsIn(dl, facts) {
  keyed(
    dl,
    facts.map((one) => ({ ...one, key: one.key ?? one.name })),
    (one) => one.key,
    () => into(el('div', { class: 'fact' }), el('dt'), el('dd')),
    (item, one) => {
      textIn(item.children[0], one.name)
      textIn(item.children[1], one.words)
      classOn(item.children[1], 'is-bad', one.tight === true)
      if (one.why !== undefined && item.title !== one.why) item.title = one.why
    },
  )
}

/** Where the empty pane's presses go: a new agent in `project` (or any), and opening a project. */
export function emptyActs(project) {
  return {
    start: pathOf({ ...HOME, view: 'start', at: project ?? '' }),
    open: pathOf({ ...HOME, view: 'folders' }),
  }
}

/** The pane on a wide screen when nothing is open: Tade's mark, and on a machine what starts work. */
export function emptyScreen() {
  const node = el('main', { class: 'pane empty-pane', attrs: { tabindex: '-1' } })
  const mark = el('div', { class: 'quiet-mark', attrs: { role: 'img' } })
  mark.setAttribute('aria-label', 'Tade: nothing is open')
  into(mark, el('span', { class: 'qm-a' }), el('span', { class: 'qm-b' }))
  const start = el('a', { class: 'btn btn-main', text: '+ New agent' })
  const open = el('a', { class: 'btn', text: 'Open project' })
  const where = el('p', { class: 'empty-in quiet' })
  const acts = into(el('div', { class: 'empty-acts' }), start, open)
  into(node, mark, acts, where)
  return {
    node,
    /** `{ inbox, project }`: the Inbox shows the mark alone; a machine, its presses under it. */
    update(view) {
      const inbox = view.inbox === true
      classOn(node, 'is-inbox', inbox)
      acts.hidden = inbox
      where.hidden = inbox || !view.project
      if (inbox) return
      const to = emptyActs(view.project ?? null)
      if (start.getAttribute('href') !== to.start) start.setAttribute('href', to.start)
      if (open.getAttribute('href') !== to.open) open.setAttribute('href', to.open)
      textIn(where, view.project ? `in ${view.project}` : '')
    },
  }
}
