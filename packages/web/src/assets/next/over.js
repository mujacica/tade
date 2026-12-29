// What opens over the page: the filter, a real `<dialog>`, so the browser keeps the focus
// inside, Escape closes it and what is under is inert. Find is `find.js`, read on its first open.

import { el, into, keyed, textIn } from '../dom.js'
import { button, sheetGestures } from './make.js'
import { toggled } from './place.js'

/** A dialog with the same outside, Escape and phone-swipe behaviour as every sheet. */
export function dialogOf(klass, label, opts = {}) {
  const node = el('dialog', { class: `over ${klass}`, attrs: { 'aria-label': label } })
  sheetGestures(node, () => node.close(), opts)
  return node
}

/**
 * The filter: every project, each with what needs you there. One, several or
 * all; a tick is in the address as soon as it is made.
 */
export function filterOf(ctx) {
  const node = dialogOf('filter', 'Filter by project')
  const head = el('div', { class: 'over-head' })
  const close = button('Done', { kind: 'main sheet-close', does: () => node.close() })
  const all = button('Show all', {
    does: () => ctx.filter({ projects: [] }),
  })
  into(head, el('h2', { text: 'Filter' }), all, close)
  const body = el('div', { class: 'over-body' })
  const projects = groupOf('Projects', (name) => {
    const place = ctx.place()
    ctx.filter({ projects: toggled(place.projects, name) })
  })
  into(body, projects.node)
  into(node, head, body)

  function groupOf(word, does) {
    const group = el('fieldset', { class: 'picks' })
    const list = el('div')
    into(group, el('legend', { text: word }), list)
    return {
      node: group,
      in(rows, picked) {
        keyed(
          list,
          rows,
          (one) => one.key,
          () => {
            const label = el('label', { class: 'pick' })
            const box = el('input', { attrs: { type: 'checkbox' } })
            box.addEventListener('change', () => does(label.getAttribute('data-key')))
            into(label, box, el('span', { class: 'pick-name' }), el('span', { class: 'pick-said' }))
            return label
          },
          (label, one) => {
            const [box, name, said] = label.children
            box.checked = picked.includes(one.key)
            textIn(name, one.name)
            textIn(said, one.said)
          },
        )
      },
    }
  }

  return {
    node,
    open() {
      if (!node.open) node.showModal()
    },
    update({ place, projects: names }) {
      if (!node.open) return
      const said = (one) =>
        [
          one.need > 0 ? `${one.need} need${one.need === 1 ? 's' : ''} you` : '',
          one.work > 0 ? `${one.work} working` : '',
          one.queue > 0 ? `${one.queue} queued` : '',
        ]
          .filter((part) => part !== '')
          .join(', ')
      projects.in(
        names.map((one) => ({ key: one.name, name: one.name, said: said(one) })),
        place.projects,
      )
      all.disabled = place.projects.length === 0
    },
  }
}
