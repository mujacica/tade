// Settings' home: one list, the same on a desk, a phone and a Duo. A setup card
// only while something is not set up (`setupNeeds`), naming what; the Changed and
// Safety chips; then every row in one shape — an icon, a title, one line of where
// it stands, and how many are changed — under the titled sections of
// `settings-groups.js`. The machine's groups are its page's `tabs`, its screens
// `screens`; Devices, Shares and Accounts say theirs from the doors the page has
// (`facts`). How this page looks on this device is a row too, to a page of its own.
// On a wide screen it stays beside what is open; on a phone it is the first page.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { HOME, pathOf } from './place.js'
import { PLAIN_WORDS } from './plain.js'
import {
  accountsSaid,
  changedSaid,
  chipAt,
  chipSaid,
  devicesSaid,
  iconOf,
  SECTIONS,
  sectionOf,
  setupNeeds,
  sharesSaid,
} from './settings-groups.js'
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

/** Settings' card pages (`plain-screen.js`'s `CARDS`): never on the rail, as in the native app. */
export const PLACES = [
  { view: 'groups', icon: 'copy' },
  { view: 'links', icon: 'folder' },
  { view: 'accounts', icon: 'person' },
]

/** What a row's title is where the machine does not name it: a screen's own name, shorter. */
const TITLES = { links: 'Projects', setup: 'Set up' }

/** A screen's line before anything about it was read: a few words, never a sentence. */
const SHORT = {
  devices: 'Pairing and notifications',
  shares: 'Links you handed out',
  extensions: 'What is on',
  updates: 'What Tade runs',
}

/** Appearance's place in Settings: this page's own, so the machine is never asked for it. */
export const APPEARANCE = 'appearance'

/** One row: its icon, its title and line, and how many are changed or how it stands. */
export function rowNode() {
  const link = el('a', { class: 'set-group' })
  const words = el('span', { class: 'set-words' })
  into(words, el('b'), el('span', { class: 'quiet' }))
  into(link, el('span', { class: 'set-icon' }), words, el('span', { class: 'set-n' }))
  return link
}

/** A row drawn from one entry: `{ key, icon, title, said, n, href, on }`, with `state` a word in place of `n`. */
export function rowIn(link, one) {
  const [mark, words, n] = link.children
  if (mark.dataset.icon !== one.icon) {
    mark.dataset.icon = one.icon
    mark.replaceChildren(icon(one.icon))
  }
  textIn(words.firstChild, one.title)
  textIn(words.lastChild, one.said)
  words.lastChild.hidden = one.said === ''
  textIn(n, one.state ?? one.n)
  n.className = one.state === undefined ? 'set-n' : 'set-state'
  if (one.n === '') n.removeAttribute('aria-label')
  else n.setAttribute('aria-label', `${one.n} changed`)
  classOn(link, 'is-warn', one.warn === true)
  classOn(link, 'is-bad', one.bad === true)
  if (one.on) link.setAttribute('aria-current', 'page')
  else link.removeAttribute('aria-current')
  link.setAttribute('href', one.href)
}

/** What this device chose, for the Appearance row: `Dark · on this device`. */
export const themeSaid = (chosen = themeKept()) =>
  `${THEMES.find((one) => one.value === chosen)?.word ?? 'System'} · on this device`

/** What each choice does, in a line under its word. */
const THEME_LINES = {
  system: 'Follows this device',
  light: 'Always light',
  dark: 'Always dark',
}

/**
 * Appearance's page: how this page looks on this device, a row each, the chosen
 * one ticked and drawn at once. Not one of the machine's settings, so its search
 * does not find it: each device keeps its own (`theme.js`). `changed` hears a choice.
 */
export function appearancePage(changed) {
  const node = el('div', {
    class: 'set-groups set-choices',
    attrs: { role: 'radiogroup', 'aria-label': 'Appearance on this device' },
  })
  const made = THEMES.map((one) => {
    const press = el('button', { class: 'set-group', attrs: { type: 'button', role: 'radio' } })
    into(
      press,
      into(
        el('span', { class: 'set-words' }),
        el('b', { text: one.word }),
        el('span', { class: 'quiet', text: THEME_LINES[one.value] }),
      ),
      into(el('span', { class: 'set-tick' }), icon('check')),
    )
    press.addEventListener('click', () => {
      drawn(keepTheme(document.documentElement, one.value))
      changed()
    })
    return press
  })
  node.append(...made)
  const drawn = (chosen) => {
    for (const [at, one] of THEMES.entries())
      made[at].setAttribute('aria-checked', one.value === chosen ? 'true' : 'false')
  }
  drawn(themeKept())
  return node
}

/** The card over the list while something is not set up: what, and the way to it. */
function setupCard() {
  const link = el('a', { class: 'set-banner' })
  link.setAttribute('href', pathOf({ ...HOME, view: 'setup' }))
  const list = el('span', { class: 'quiet' })
  into(
    link,
    into(el('span', { class: 'set-icon' }), icon('settings')),
    into(el('span', { class: 'set-words' }), el('b', { text: 'Finish setting up' }), list),
    el('span', { class: 'set-go', text: '›', attrs: { 'aria-hidden': 'true' } }),
  )
  return { node: link, said: list }
}

/** The rows of the list, in their sections, out of what the machine and the doors said. */
export function homeRows({ tabs = [], screens = [], facts = {}, isServer = false, at = '' }) {
  const rows = []
  for (const tab of tabs) {
    // A group with a card page (`menu`) is its place's row (`PLACES`), listed by its tab only while open.
    if (tab.menu === true && tab.on !== true) continue
    rows.push({
      key: tab.at,
      icon: iconOf(tab.at),
      title: tab.words,
      said: tab.said ?? tab.question ?? '',
      n: changedSaid(tab),
      href: settingsAt(tab.at),
      on: tab.on === true,
    })
  }
  const projects = tabs.find((one) => one.at === 'projects')
  const groups = tabs.find((one) => one.at === 'project-groups')
  const placeSaid = {
    links: projects?.said ?? 'Which accounts each runs on',
    groups: groups?.said ?? 'Projects that belong together',
    accounts: accountsSaid(facts.accounts) || 'Who agents and Tade run as',
  }
  for (const one of PLACES)
    rows.push({
      key: one.view,
      icon: one.icon,
      title: TITLES[one.view] ?? PLAIN_WORDS[one.view].name,
      said: placeSaid[one.view],
      n: '',
      href: pathOf({ ...HOME, view: one.view }),
      on: false,
    })
  const shared = Object.fromEntries(screens.map((one) => [one.at, one.said ?? '']))
  const screenSaid = {
    devices: devicesSaid(facts.away),
    shares: sharesSaid(facts.shares),
    extensions: shared.extensions,
    updates: shared.updates,
  }
  for (const view of ['devices', 'shares', 'extensions', 'updates'])
    rows.push({
      key: view,
      icon: iconOf(view),
      title: TITLES[view] ?? PLAIN_WORDS[view].name,
      said: screenSaid[view] || SHORT[view],
      n: '',
      href: pathOf({ ...HOME, view }),
      on: false,
      warn: view === 'updates' && /^\d/.test(screenSaid.updates ?? ''),
    })
  // A server sets itself up from its own screens (`SERVER_LINKS`); a machine from Set up.
  if (!isServer) {
    const needs = setupNeeds(facts.away, facts.accounts, facts.places)
    // Accounts that could not be asked are not accounts that work.
    const read = facts.away !== undefined && Array.isArray(facts.accounts?.accounts)
    rows.push({
      key: 'setup',
      icon: iconOf('setup'),
      title: 'Set up',
      said: !read
        ? 'Servers, models and apps'
        : needs.length === 0
          ? 'Everything works'
          : `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you`,
      n: '',
      href: pathOf({ ...HOME, view: 'setup' }),
      on: false,
      warn: needs.length > 0,
    })
  }
  rows.push({
    key: APPEARANCE,
    icon: iconOf(APPEARANCE),
    title: 'Appearance',
    said: themeSaid(),
    n: '',
    href: settingsAt(APPEARANCE),
    on: at === APPEARANCE,
  })
  return SECTIONS.map((section) => ({
    ...section,
    rows: rows
      .filter((one) => sectionOf(one.key) === section.key)
      .sort((a, b) => order(section, a.key) - order(section, b.key)),
  })).filter((section) => section.rows.length > 0)
}

const order = (section, key) => {
  const at = section.holds.indexOf(key)
  return at === -1 ? section.holds.length : at
}

/** One section: its title, and its rows as one card. */
function sectionNode() {
  const node = el('section', { class: 'set-sec' })
  const title = el('h3', { class: 'set-sec-title' })
  const rows = el('div', { class: 'set-groups' })
  into(node, title, rows)
  return node
}

export function settingsHome() {
  const node = el('nav', { class: 'settings-home', attrs: { 'aria-label': 'Settings' } })
  const chips = el('div', { class: 'set-chips' })
  const sections = el('div', { class: 'set-secs' })
  const setup = setupCard()
  setup.node.hidden = true
  // A Tade Server's own screens, where this page is a server's (`you.server`), as rows.
  const server = el('section', {
    class: 'set-sec set-server',
    attrs: { 'aria-label': 'This server' },
  })
  server.hidden = true
  const serverRows = el('div', { class: 'set-groups' })
  into(server, el('h3', { class: 'set-sec-title', text: 'This server' }), serverRows)
  for (const [at, name] of SERVER_LINKS) {
    const link = rowNode()
    rowIn(link, {
      key: at,
      icon: 'lock',
      title: name,
      said: '',
      n: '',
      href: pathOf({ ...HOME, view: 'server', at }),
      on: false,
    })
    serverRows.append(link)
  }
  into(node, setup.node, chips, server, sections)
  return {
    node,
    /**
     * `tabs` the machine's groups, `chips` its filters and `screens` its own
     * screens' lines; `facts` the answers of `/api/away`, `/api/accounts` and
     * `/api/shares` and the rail's `places`, each absent until read; `typed`
     * what is in the search; `on` whether it is drawn at all, and `home`
     * whether it is the page rather than beside one; `at` the page of it that is open.
     */
    update({
      tabs,
      chips: filters,
      screens = [],
      facts = {},
      typed,
      on,
      home,
      isServer = false,
      at = '',
    }) {
      node.hidden = !on
      if (!on) return
      server.hidden = !isServer
      classOn(node, 'is-page', home)
      // Only while something is not set up, and only where the list is the page.
      const needs = isServer ? [] : setupNeeds(facts.away, facts.accounts, facts.places)
      setup.node.hidden = needs.length === 0 || !home
      textIn(setup.said, needs.join(' · '))
      keyed(
        chips,
        filters ?? [],
        (one) => one.at,
        () => el('a', { class: 'set-chip' }),
        (link, one) => {
          textIn(link, chipSaid(one))
          classOn(link, 'is-none', (one.n ?? 0) === 0)
          if (one.on && typed === '') link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
          link.setAttribute('href', settingsAt(chipAt(one)))
        },
      )
      keyed(
        sections,
        homeRows({ tabs, screens, facts, isServer, at }),
        (one) => one.key,
        sectionNode,
        (section, one) => {
          const [title, rows] = section.children
          textIn(title, one.title)
          keyed(rows, one.rows, (row) => row.key, rowNode, rowIn)
        },
      )
    },
  }
}
