// The bar over one project's or one group's page: back to all of them, the one before, this
// one among them, the one after (`plain-parts.js`'s `pickerOf`), kept in view as it scrolls.

import { el } from '../dom.js'
import { HOME, pathOf } from './place.js'

export function pickerNode(ctx) {
  const node = el('nav', { class: 'set-picker', attrs: { 'aria-label': 'Which one' } })
  node.hidden = true
  return {
    node,
    update(chosen) {
      node.hidden = chosen === null
      const is = JSON.stringify(chosen)
      if (chosen === null || node.tadeIs === is) return
      node.tadeIs = is
      const go = (at) => pathOf({ ...HOME, view: chosen.view, at: at ?? '' })
      const step = (to, label, text) => {
        const link = el('a', { class: 'btn quiet', text, attrs: { 'aria-label': label } })
        if (to === null) link.setAttribute('aria-disabled', 'true')
        else link.setAttribute('href', go(to))
        return link
      }
      const pick = el('select', { attrs: { 'aria-label': `Which of ${chosen.words}` } })
      for (const one of chosen.all) {
        const option = el('option', { text: one.title, attrs: { value: one.id } })
        if (one.id === chosen.at) option.setAttribute('selected', '')
        pick.append(option)
      }
      pick.addEventListener('change', () => ctx.go({ ...HOME, view: chosen.view, at: pick.value }))
      node.replaceChildren(
        el('a', {
          class: 'btn quiet',
          text: `‹ All ${chosen.words.toLowerCase()}`,
          attrs: { href: go('') },
        }),
        step(chosen.before, 'The one before', '‹'),
        pick,
        step(chosen.after, 'The one after', '›'),
      )
    },
  }
}
