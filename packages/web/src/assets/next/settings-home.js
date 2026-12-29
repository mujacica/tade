// Settings' home: the Changed and Safety chips, the machine's groups (`@tade/core`'s
// `GROUPS`, its page's `tabs`) with Tade itself under them, the machine's own screens,
// and how this page looks on this device. On a wide screen it stays beside what is
// open; on a phone it is the first page.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { HOME, pathOf } from './place.js'
import { PLAIN_WORDS } from './plain.js'
import { changedSaid, chipAt, chipSaid, iconOf, MACHINE_SCREENS } from './settings-groups.js'
import { keepTheme, THEMES, themeKept } from './theme.js'

const settingsAt = (at) => pathOf({ ...HOME, view: 'settings', at })

/** A Tade Server's own screens, by their word (`server-screen.js`'s), as Settings lists them. */
const SERVER_LINKS = [
  ['setup', 'Set up the server'],
  ['settings', 'Server settings'],
  ['people', 'People'],
  ['you', 'You'],
  ['nodes', 'Boxes and nodes'],
  ['intake', 'Requests from outside'],
  ['grants', 'Grants'],
  ['records', 'Records'],
]

/**
 * How this page looks on this device: light, dark or the system's. Not one of
 * the machine's settings, so it is not found by its search: each device keeps
 * its own (`theme.js`).
 */
function themeChoice() {
  const node = el('p', {
    class: 'theme-choice quiet',
    attrs: { role: 'radiogroup', 'aria-label': 'Appearance on this device' },
  })
  const presses = el('span', { class: 'theme-presses' })
  const made = THEMES.map((one) => {
    const press = el('button', {
      class: 'btn bare pick-press',
      text: one.word,
      attrs: { type: 'button', role: 'radio' },
    })
    press.addEventListener('click', () => drawn(keepTheme(document.documentElement, one.value)))
    return press
  })
  presses.append(...made)
  into(node, el('span', { text: 'Appearance on this device:' }), presses)
  const drawn = (chosen) => {
    for (const [at, one] of THEMES.entries()) {
      const on = one.value === chosen
      made[at].setAttribute('aria-checked', on ? 'true' : 'false')
      classOn(made[at], 'is-on', on)
    }
  }
  drawn(themeKept())
  return node
}

/** One group's row: its icon, its name and state, and how many are changed. */
function groupRow() {
  const link = el('a', { class: 'set-group' })
  const words = el('span', { class: 'set-words' })
  into(words, el('b'), el('span', { class: 'quiet' }))
  into(link, el('span', { class: 'set-icon' }), words, el('span', { class: 'set-n' }))
  return link
}

/** A link to a place in Settings, said as a link says it where that is where you are. */
function linkIn(link, at, on) {
  if (on) link.setAttribute('aria-current', 'page')
  else link.removeAttribute('aria-current')
  link.setAttribute('href', settingsAt(at))
}

function groupIn(link, tab) {
  const [mark, words, n] = link.children
  if (mark.dataset.icon !== iconOf(tab.at)) {
    mark.dataset.icon = iconOf(tab.at)
    mark.replaceChildren(icon(iconOf(tab.at)))
  }
  textIn(words.firstChild, tab.words)
  textIn(words.lastChild, tab.said ?? tab.question ?? '')
  textIn(n, changedSaid(tab))
  n.setAttribute('aria-label', n.textContent === '' ? '' : `${n.textContent} changed`)
  linkIn(link, tab.at, tab.on)
}

/** Settings' card pages (`plain-screen.js`'s `CARDS`): never on the rail, as in the native app. */
export const PLACES = [
  { view: 'groups', icon: 'copy' },
  { view: 'links', icon: 'folder' },
  { view: 'accounts', icon: 'person' },
]

/** One of `PLACES`, drawn as a group's row. */
function placeRow(one) {
  const link = groupRow()
  const [mark, words] = link.children
  mark.replaceChildren(icon(one.icon))
  textIn(words.firstChild, PLAIN_WORDS[one.view].name)
  textIn(words.lastChild, PLAIN_WORDS[one.view].said)
  link.setAttribute('href', pathOf({ ...HOME, view: one.view }))
  return link
}

export function settingsHome() {
  const node = el('nav', { class: 'settings-home', attrs: { 'aria-label': 'Settings' } })
  const chips = el('div', { class: 'set-chips' })
  const groups = el('div', { class: 'set-groups' })
  const links = el('div', { class: 'set-groups is-links' })
  const screens = el('ul', { class: 'set-screens' })
  for (const view of MACHINE_SCREENS) {
    const link = el('a', { text: PLAIN_WORDS[view].name })
    link.setAttribute('href', pathOf({ ...HOME, view }))
    screens.append(into(el('li'), link))
  }
  // A Tade Server's own screens, where this page is a server's (`you.server`).
  const server = el('ul', {
    class: 'set-screens set-server',
    attrs: { 'aria-label': 'This server' },
  })
  server.hidden = true
  for (const [at, name] of SERVER_LINKS) {
    const link = el('a', { text: name })
    link.setAttribute('href', pathOf({ ...HOME, view: 'server', at }))
    server.append(into(el('li'), link))
  }
  const theme = themeChoice()
  // Setup is a banner over the groups, not a link under them: what is set up here, and what is next.
  const setup = el('a', { class: 'set-banner' })
  setup.setAttribute('href', pathOf({ ...HOME, view: 'setup' }))
  into(
    setup,
    // An icon, not a mark: the banner does not know how setup stands, the board does.
    into(el('span', { class: 'set-icon' }), icon('settings')),
    into(
      el('span', { class: 'set-words' }),
      el('b', { text: 'Set up this machine' }),
      el('span', { class: 'quiet', text: PLAIN_WORDS.setup.said }),
    ),
    el('span', { class: 'set-go', text: '›', attrs: { 'aria-hidden': 'true' } }),
  )
  const places = el('div', {
    class: 'set-groups is-places',
    attrs: { role: 'group', 'aria-label': 'Projects and accounts' },
  })
  for (const one of PLACES) places.append(placeRow(one))
  into(node, setup, chips, groups, places, links, server, screens, theme)
  return {
    node,
    /**
     * `tabs` the machine's groups and `chips` its filters; `typed` what is in
     * the search; `on` whether it is drawn at all, and `home` whether it is
     * the page rather than beside one.
     */
    update({ tabs, chips: filters, typed, on, home, isServer = false }) {
      node.hidden = !on
      if (!on) return
      server.hidden = !isServer
      // A server sets itself up from its own screens (`SERVER_LINKS`); the banner is a machine's.
      setup.hidden = isServer || !home
      classOn(node, 'is-page', home)
      keyed(
        chips,
        filters ?? [],
        (one) => one.at,
        () => el('a', { class: 'set-chip' }),
        (link, one) => {
          textIn(link, chipSaid(one))
          linkIn(link, chipAt(one), one.on && typed === '')
        },
      )
      keyed(
        groups,
        // A group with a card page (`menu`) is listed only while open (an older link).
        tabs.filter((one) => one.link !== true && (one.menu !== true || one.on)),
        (one) => one.at,
        groupRow,
        groupIn,
      )
      keyed(
        links,
        tabs.filter((one) => one.link === true),
        (one) => one.at,
        groupRow,
        groupIn,
      )
    },
  }
}
