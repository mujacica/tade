// What stands around the list and the pane: the sidebar on a wide screen, the
// bottom bar on a narrow one, the head of the list, and the bars the page
// raises about itself. Built once and patched, never rebuilt.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { pressureOf, shareSaid } from './folds.js'
import { button, kbd } from './make.js'
import { filtered, filterSaid, HOME, MACHINE, onPlain, pathOf } from './place.js'
import { keepTheme, nextTheme, THEMES, themeKept } from './theme.js'
import { agoSaid, untilSaid } from './words.js'

/**
 * The screens at the top of the sidebar: the Inbox, which is what waits on you,
 * then Documents, Projects and Settings. The queue is drawn in each project, and
 * the conversation with Tade is at the sidebar's foot (`TALK`).
 */
const SCREENS = [
  { key: 'you', word: 'Inbox', icon: 'inbox', count: 'need', hot: true },
  { key: 'docs', word: 'Documents', icon: 'file', count: 'docs' },
  { key: 'projects', word: 'Projects', icon: 'folder', also: 'project' },
  // Every setting, and the screens that are about the machine (`settings-groups.js`).
  { key: 'settings', word: 'Settings', icon: 'more', side: true, plain: true },
]
const TALK = { key: 'tade', word: 'Tade', icon: 'talk' }
/** Five fit along a phone's foot, Find the fifth: Settings is at the end of the list, and in Find. */
const TABS = [...SCREENS.filter((screen) => screen.side !== true), TALK]

export const THEME_WORDS = {
  system: 'Colours: as the system',
  dark: 'Colours: dark',
  light: 'Colours: light',
}

/** The key that opens Find and every act: ⌘K where the keyboard has one, else Ctrl K. */
export const FIND_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
  ? '⌘K'
  : 'Ctrl K'

export function frameOf(ctx) {
  const side = sideOf(ctx)
  const tabs = tabsOf(ctx)
  const bars = el('div', { class: 'bars', attrs: { role: 'status' } })
  const list = el('section', { class: 'list', attrs: { 'aria-label': 'List' } })
  const head = el('header', { class: 'lh' })
  const title = el('h1')
  const outside = el('p', { class: 'quiet outside-need' })
  const find = button('Find or do anything', {
    kind: 'bare find-press',
    icon: 'search',
    key: FIND_KEY,
    does: () => ctx.find(),
  })
  const tools = el('div', { class: 'tools' })
  const pick = button('', {
    kind: 'pick-press',
    icon: 'filter',
    key: 'F',
    does: () => ctx.openFilter(),
  })
  const clear = button('', {
    kind: 'bare clear',
    icon: 'close',
    label: 'Show all projects',
    does: () => ctx.filter({ projects: [] }),
  })
  const by = button('By project', { kind: 'by', does: () => ctx.byProject() })
  into(tools, pick, clear, by)
  into(head, title, find)
  into(list, head, tools, outside, bars)
  const announce = el('p', { class: 'sr-only', attrs: { 'aria-live': 'polite' } })

  return {
    side,
    tabs,
    list,
    announce,
    update(view) {
      const { place } = view
      textIn(title, 'Inbox')
      textIn(pick.querySelector('.btn-words'), filterSaid(place))
      classOn(pick, 'is-on', filtered(place))
      clear.hidden = !filtered(place)
      outside.hidden = !filtered(place)
      const needs = view.outside === 1 ? '1 more needs you' : `${view.outside} more need you`
      textIn(
        outside,
        view.outside === 0
          ? 'Nothing that needs you is outside this filter.'
          : `${needs} outside this filter.`,
      )
      by.setAttribute('aria-pressed', place.byProject ? 'true' : 'false')
      side.update(view)
      tabs.update(view)
      barsIn(bars, view.bars)
    },
  }
}

/** One screen's link, for the sidebar and the bottom bar alike. */
function screenLink(ctx, screen, drawn) {
  const link = el('a', { attrs: { href: HOME_OF(screen.key, HOME) } })
  if (drawn) link.append(icon(screen.icon))
  into(link, el('span', { text: screen.word }), el('span', { class: 'n' }))
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    ctx.screen(screen.key)
  })
  return link
}

const HOME_OF = (view, place) =>
  pathOf({
    ...HOME,
    view,
    projects: place.projects,
    byProject: place.byProject,
  })

function screensIn(links, view, screens = SCREENS) {
  for (const [at, screen] of screens.entries()) {
    const link = links[at]
    const { view: now } = view.place
    const on =
      now === screen.key || now === screen.also || (screen.plain === true && onPlain(view.place))
    classOn(link, 'on', on)
    if (on) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
    const n = screen.count === undefined ? 0 : view.counts[screen.count]
    classOn(link, 'hot', screen.hot === true && n > 0)
    const all = screen.count === undefined ? 0 : view.all[screen.count]
    // The Inbox says all clear in Tade's amber, as the window's tile does
    // (`inbox-tile.ts`): only when nothing waits anywhere, never under a filter.
    const clear = screen.hot === true && all === 0
    classOn(link, 'clear', clear)
    // Filtered, how many of how many, so a small number is never read as all of it.
    textIn(link.lastChild, clear ? '✓' : n === all ? (n > 0 ? String(n) : '') : `${n} of ${all}`)
    link.setAttribute('href', HOME_OF(screen.key, view.place))
  }
}

function tabsOf(ctx) {
  const node = el('nav', { class: 'tabs', attrs: { 'aria-label': 'Screens' } })
  const links = TABS.map((screen) => screenLink(ctx, screen, true))
  const find = el('button', { attrs: { type: 'button' } })
  into(find, icon('search'), el('span', { text: 'Find' }))
  find.addEventListener('click', () => ctx.find())
  into(node, ...links, find)
  return { node, update: (view) => screensIn(links, view, TABS) }
}

/**
 * Whether the conversation with Tade stays open beside everything on a very
 * wide screen: off at every load, as the person asked for it folded by default,
 * and kept in memory alone (nothing new goes on a device's disk, `assets.test.ts`).
 */
let beside = false
export const talkBeside = () => beside
const keepBeside = (on) => {
  beside = on
}

function sideOf(ctx) {
  const node = el('aside', {
    class: 'side',
    attrs: { 'aria-label': 'Screens, projects and machines' },
  })
  const brand = el('div', { class: 'brand' })
  into(brand, el('i', { attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Tade' }))
  const nav = el('nav', { class: 'nav' })
  const links = SCREENS.map((screen) => screenLink(ctx, screen, false))
  const find = el('button', { attrs: { type: 'button' } })
  into(find, el('span', { text: 'Find or do' }), kbd(FIND_KEY))
  find.addEventListener('click', () => ctx.find())
  into(nav, ...links, find)
  const projects = linksOf('Projects')
  const machines = linksOf('Machines')
  machines.node.classList.add('is-machines')
  // The conversation is always at the foot, and stays beside only when asked to.
  const talk = el('div', { class: 'nav side-talk' })
  const talkLink = screenLink(ctx, TALK, false)
  const beside = el('button', { class: 'beside', attrs: { type: 'button' } })
  beside.addEventListener('click', () => {
    keepBeside(!talkBeside())
    ctx.paint()
  })
  into(talk, into(el('div', { class: 'side-talk-row' }), talkLink, beside))
  const foot = el('div', { class: 'foot' })
  const limits = limitsOf()
  const live = el('p', { class: 'live' })
  const theme = el('button', { class: 'foot-press', attrs: { type: 'button' } })
  const themeIn = () => textIn(theme, THEME_WORDS[themeKept()])
  theme.addEventListener('click', () => {
    keepTheme(nextTheme(themeKept()))
    themeIn()
  })
  themeIn()
  into(foot, limits.node, live, theme)
  into(node, brand, nav, projects.node, machines.node, talk, foot)
  return {
    node,
    update(view) {
      screensIn(links, view)
      screensIn([talkLink], view, [TALK])
      const on = talkBeside()
      beside.setAttribute('aria-pressed', on ? 'true' : 'false')
      textIn(beside, on ? 'Beside: on' : 'Beside')
      beside.title = on
        ? 'The conversation stays open beside everything on a wide screen'
        : 'Keep the conversation open beside everything on a wide screen'
      projects.in(
        view.projects.map((one) => ({
          key: one.name,
          name: one.name,
          need: one.need,
          said: one.work > 0 ? `${one.work} working` : '',
          href: PROJECT_AT(view.place, one.name),
          here: view.place.view === 'project' && view.place.project === one.name,
        })),
      )
      machines.in(
        view.machines.map((one) => ({
          key: 'here',
          name: one.name,
          need: one.need,
          said: one.said,
          href: pathOf(MACHINE),
          here: view.place.view === 'machine',
        })),
      )
      limits.update(view.limits, view.now)
      textIn(live, view.live)
    },
  }
}

/**
 * Names that each open their own overview: a project's screen, or a machine's.
 * Filtering is the Inbox's (its filter), never a press here.
 */
function linksOf(word) {
  const node = el('div', { class: 'nav picks-side' })
  const list = el('div')
  into(node, el('p', { class: 'cap', text: word }), list)
  return {
    node,
    in(rows) {
      keyed(
        list,
        rows,
        (one) => one.key,
        () => saidOf(el('a', { class: 'side-pick' })),
        (link, one) => {
          saidIn(link, one)
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
          classOn(link, 'on', one.here)
          if (one.here) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
        },
      )
    },
  }
}

/**
 * A name in the sidebar and what is said of it. What is spoken is what is shown,
 * with the words a figure alone leaves out after it.
 */
function saidOf(node) {
  const more = el('span', { class: 'sr-only' })
  return into(node, el('span', { class: 'pick-name' }), ' ', el('span', { class: 'n' }), ' ', more)
}

function saidIn(node, one) {
  const [name, n, more] = node.children
  textIn(name, one.name)
  classOn(node, 'hot', one.need > 0)
  textIn(n, one.need > 0 ? String(one.need) : one.said)
  textIn(more, one.need === 0 ? '' : one.need === 1 ? 'needs you' : 'need you')
}

/** Where a project's screen is, with the filter as it is. */
const PROJECT_AT = (place, name) => pathOf({ ...place, view: 'project', project: name, task: null })

/**
 * The plan limits: a bar for each window of each sign-in, with its share in
 * figures. A sign-in that could not say is left out (its account says why), and
 * two of the same name are told apart by where they are.
 */
export function limitsOf() {
  const node = el('div', { class: 'limits' })
  return {
    node,
    update(limits, now) {
      const told = namedApart(limits.filter((one) => one.why === null))
      const rows = told.flatMap((one) => [
        ...one.windows.map((window) => ({
          key: `${one.key}|${window.label}`,
          word: `${one.name}, ${window.label}`,
          said: shareSaid(one, window.used),
          used: window.used,
          why: untilSaid(window.resetsAt, now),
        })),
        // Started over since the reading: a word and an empty bar, never the
        // share it had, and no tone, because how full the new one is nobody said.
        ...one.reset.map((window) => ({
          key: `${one.key}|${window.label}`,
          word: `${one.name}, ${window.label}`,
          said: 'reset',
          used: null,
          why: startedSaid(window.at, now),
        })),
      ])
      keyed(
        node,
        rows,
        (one) => one.key,
        () => {
          const item = el('div', { class: 'lim' })
          into(item, into(el('p'), el('span'), el('b')), into(el('div', { class: 'bar' }), el('i')))
          return item
        },
        (item, one) => {
          const [line, bar] = item.children
          textIn(line.firstChild, one.word)
          textIn(line.lastChild, one.said)
          if (item.title !== one.why) item.title = one.why
          const width = `${Math.min(100, one.used ?? 0)}%`
          if (bar.firstChild.style.width !== width) bar.firstChild.style.width = width
          const tone = one.used === null ? null : pressureOf(one.used)
          classOn(item, 'is-warm', tone === 'need')
          classOn(item, 'is-tight', tone === 'fail')
        },
      )
    },
  }
}

/** When a window started over, in words: `started again 2 h ago`, and nothing where it is not known. */
function startedSaid(at, now) {
  const ago = agoSaid(at, now)
  if (ago === '') return ''
  return ago === 'now' ? 'started again just now' : `started again ${ago} ago`
}

/** Sign-ins with their names told apart: one name twice is numbered. */
export function namedApart(limits) {
  const count = new Map()
  for (const one of limits) count.set(one.name, (count.get(one.name) ?? 0) + 1)
  const nth = new Map()
  return limits.map((one) => {
    if (count.get(one.name) < 2) return one
    const n = (nth.get(one.name) ?? 0) + 1
    nth.set(one.name, n)
    return { ...one, name: `${one.name} (#${n})` }
  })
}

/** The bars, rebuilt only when the set of them changes, so a press under a thumb stays. */
function barsIn(node, bars) {
  keyed(
    node,
    bars,
    (one) => one.key,
    (one) => {
      const bar = el('div', { class: 'note' })
      const lead = el('b')
      const under = el('span', { class: 'under' })
      into(bar, into(el('p'), lead, under))
      if (one.press !== undefined)
        bar.append(button(one.press.said, { does: () => bar.tadePress?.() }))
      // One that is only news can be put away.
      if (one.shut !== undefined)
        bar.append(
          button('', {
            kind: 'bare note-shut',
            icon: 'close',
            label: 'Hide this',
            does: () => bar.tadeShut?.(),
          }),
        )
      return bar
    },
    (bar, one) => {
      bar.tadePress = one.press?.does
      bar.tadeShut = one.shut
      textIn(bar.querySelector('b'), one.lead)
      textIn(
        bar.querySelector('.under'),
        one.under === undefined || one.under === '' ? '' : ` ${one.under}`,
      )
    },
  )
}

/** The colour choices as things Find can do. */
export function themeActions() {
  return THEMES.map((one) => ({
    key: `theme:${one}`,
    name: THEME_WORDS[one],
    said: one === themeKept() ? 'now' : '',
    group: 'Colours',
    does: () => keepTheme(one),
  }))
}
