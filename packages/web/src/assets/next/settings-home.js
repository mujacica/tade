// The Settings screen's first page: a search over every setting, then a few
// sections, each a list of whole-row links to a group of settings or a screen
// about the machine (`settings-groups.js`). Typing narrows the links to the ones
// that match, while the machine's own search finds the settings themselves
// (`plain-screen.js` draws those as it draws any page).

import { el, into, keyed, textIn } from '../dom.js'
import { HOME, pathOf } from './place.js'
import { PLAIN_WORDS } from './plain.js'
import { linkMatches, settingsIndex } from './settings-groups.js'

const hrefOf = (link) =>
  pathOf(
    link.kind === 'group'
      ? { ...HOME, view: 'settings', at: link.at }
      : { ...HOME, view: link.view },
  )

export function settingsHome() {
  const node = el('div', { class: 'settings-home' })
  const sections = el('div', { class: 'settings-sections' })
  const none = el('p', { class: 'quiet' })
  into(node, sections, none)
  return {
    node,
    /** `tabs` the machine's groups; `typed` what is in the search; hidden where it is not the screen. */
    update({ tabs, typed, on }) {
      node.hidden = !on
      if (!on) return
      const all = settingsIndex(tabs, PLAIN_WORDS)
        .map((one) => ({
          ...one,
          links: typed === '' ? one.links : one.links.filter((link) => linkMatches(link, typed)),
        }))
        .filter((one) => one.links.length > 0)
      none.hidden = all.length > 0 || typed === ''
      textIn(none, 'No group or screen is called that.')
      keyed(
        sections,
        all,
        (one) => one.key,
        () => {
          const part = el('section', { class: 'sec settings-section' })
          const head = el('header')
          head.append(el('h3'))
          return into(part, head, el('ul', { class: 'settings-links' }))
        },
        (part, one) => {
          const [head, list] = part.children
          textIn(head.firstChild, one.word)
          keyed(
            list,
            one.links,
            (link) => link.key,
            () => {
              const item = el('li')
              const link = el('a', { class: 'settings-link' })
              into(link, el('b'), el('span', { class: 'quiet' }))
              item.append(link)
              return item
            },
            (item, link) => {
              const [name, said] = item.firstChild.children
              textIn(name, link.name)
              textIn(said, link.said)
              said.hidden = link.said === ''
              const href = hrefOf(link)
              if (item.firstChild.getAttribute('href') !== href)
                item.firstChild.setAttribute('href', href)
            },
          )
        },
      )
    },
  }
}
