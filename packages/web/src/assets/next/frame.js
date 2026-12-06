// What stands around the list and the pane: the sidebar on a wide screen, the
// bottom bar on a narrow one, the head of the list, and the bars the page
// raises about itself. Built once and patched, never rebuilt.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { button, kbd } from './make.js'
import { filtered, filterSaid, HOME, onPlain, pathOf, toggled } from './place.js'
import { keepTheme, nextTheme, THEMES, themeKept } from './theme.js'
import { untilSaid } from './words.js'

/** The screens in the sidebar and the bottom bar. */
const SCREENS = [
  { key: 'you', word: 'For you', icon: 'inbox', count: 'need', hot: true },
  { key: 'tade', word: 'Tade', icon: 'talk' },
  { key: 'queue', word: 'Queue', icon: 'queue', count: 'queue' },
  { key: 'projects', word: 'Projects', icon: 'folder', also: 'project' },
  // Five fit along a phone's foot: there it is at the end of the list, and in Find.
  { key: 'docs', word: 'Documents', icon: 'file', count: 'docs', side: true },
  // Where the other plain screens are found too (`plain-screen.js`'s own list of them).
  { key: 'settings', word: 'Settings and the rest', icon: 'more', side: true, plain: true },
]
const TABS = SCREENS.filter((screen) => screen.side !== true)

export const THEME_WORDS = {
  system: 'Colours: as the system',
  dark: 'Colours: dark',
  light: 'Colours: light',
}

export function frameOf(ctx) {
  const side = sideOf(ctx)
  const tabs = tabsOf(ctx)
  const bars = el('div', { class: 'bars', attrs: { role: 'status' } })
  const list = el('section', { class: 'list', attrs: { 'aria-label': 'List' } })
  const head = el('header', { class: 'lh' })
  const title = el('h1')
  const outside = el('p', { class: 'quiet outside-need' })
  const find = button('Find', {
    kind: 'bare find-press',
    icon: 'search',
    key: 'Ctrl K',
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
    label: 'Show all projects and machines',
    does: () => ctx.filter({ projects: [], machines: [] }),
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
      textIn(title, 'For you')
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
    machines: place.machines,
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
    // Filtered, how many of how many, so a small number is never read as all of it.
    textIn(link.lastChild, n === all ? (n > 0 ? String(n) : '') : `${n} of ${all}`)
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

function sideOf(ctx) {
  const node = el('aside', {
    class: 'side',
    attrs: { 'aria-label': 'Screens, projects and machines' },
  })
  const brand = el('div', { class: 'brand' })
  into(brand, el('i', { attrs: { 'aria-hidden': 'true' } }), el('span', { text: 'Tade' }))
  const nav = el('nav', { class: 'nav' })
  const links = SCREENS.map((screen) => screenLink(ctx, screen, false))
  const all = el('button', { attrs: { type: 'button' } })
  into(all, el('span', { text: 'Everything else' }), kbd('Ctrl K'))
  all.addEventListener('click', () => ctx.find())
  into(nav, ...links, all)
  const projects = projectsOf(ctx)
  const machines = picksOf('Machines', (name, also) => {
    const held = ctx.place().machines
    ctx.filter({
      machines: also ? toggled(held, name) : held.length === 1 && held[0] === name ? [] : [name],
    })
  })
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
  into(node, brand, nav, projects.node, machines.node, foot)
  return {
    node,
    update(view) {
      screensIn(links, view)
      projects.in(
        view.projects.map((one) => ({
          key: one.name,
          name: one.name,
          need: one.need,
          said: one.work > 0 ? `${one.work} working` : '',
        })),
        view.place,
      )
      machines.in(
        view.machines.map((one) => ({
          key: one.machine,
          name: one.name,
          need: one.need,
          said: one.said,
        })),
        view.place.machines,
      )
      limits.update(view.limits, view.now)
      textIn(live, view.live)
    },
  }
}

/**
 * The projects: a name opens its screen, and the funnel beside it shows only it
 * everywhere, with ctrl or shift as well as what is shown already.
 */
function projectsOf(ctx) {
  const node = el('div', { class: 'nav picks-side' })
  const list = el('div')
  into(node, el('p', { class: 'cap', text: 'Projects' }), list)
  return {
    node,
    in(rows, place) {
      keyed(
        list,
        rows,
        (one) => one.key,
        () => {
          const row = el('div', { class: 'side-project' })
          const link = el('a')
          saidOf(link)
          const only = el('button', { attrs: { type: 'button' } })
          only.append(icon('filter'))
          only.addEventListener('click', (event) => {
            const name = row.getAttribute('data-key')
            const held = ctx.place().projects
            if (event.ctrlKey || event.metaKey || event.shiftKey) {
              ctx.filter({ projects: toggled(held, name) })
            } else ctx.filter({ projects: held.length === 1 && held[0] === name ? [] : [name] })
          })
          return into(row, link, only)
        },
        (row, one) => {
          const [link, only] = row.children
          saidIn(link, one)
          link.setAttribute('href', PROJECT_AT(place, one.name))
          const here = place.view === 'project' && place.project === one.name
          classOn(link, 'on', here)
          if (here) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
          const on = place.projects.includes(one.key)
          only.setAttribute('aria-pressed', on ? 'true' : 'false')
          only.setAttribute('aria-label', `Show only ${one.name}`)
          only.title = on ? 'In the filter' : 'Show only this project'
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
const PROJECT_AT = (place, name) =>
  pathOf({ ...place, view: 'project', project: name, task: null, machine: '' })

/** A list of names to filter by: a press picks one, with ctrl or shift it adds one. */
function picksOf(word, does) {
  const node = el('div', { class: 'nav picks-side' })
  const list = el('div')
  into(node, el('p', { class: 'cap', text: word }), list)
  return {
    node,
    in(rows, picked) {
      keyed(
        list,
        rows,
        (one) => one.key,
        () => {
          const press = el('button', { class: 'side-pick', attrs: { type: 'button' } })
          saidOf(press)
          press.addEventListener('click', (event) =>
            does(press.getAttribute('data-key'), event.ctrlKey || event.metaKey || event.shiftKey),
          )
          return press
        },
        (press, one) => {
          saidIn(press, one)
          const on = picked.includes(one.key)
          classOn(press, 'on', on)
          press.setAttribute('aria-pressed', on ? 'true' : 'false')
        },
      )
    },
  }
}

/** The plan limits: a bar for each window of each sign-in, with its share in figures. */
export function limitsOf() {
  const node = el('div', { class: 'limits' })
  return {
    node,
    update(limits, now) {
      const rows = limits.flatMap((one) =>
        one.why !== null
          ? [{ key: one.key, word: one.name, said: 'cannot tell', used: null, why: one.why }]
          : one.windows.map((window) => ({
              key: `${one.key}|${window.label}`,
              word: `${one.name}, ${window.label}`,
              said: `${window.used}%`,
              used: window.used,
              why: untilSaid(window.resetsAt, now),
            })),
      )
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
          bar.hidden = one.used === null
          const width = `${Math.min(100, one.used ?? 0)}%`
          if (bar.firstChild.style.width !== width) bar.firstChild.style.width = width
          classOn(item, 'is-tight', (one.used ?? 0) >= 90)
        },
      )
    },
  }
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
