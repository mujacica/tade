// What stands around everything else, as the window's own regions: the rail
// (`rail.js`), the project tabs along the top with Find, the agents sidebar
// (`agents.js`), the pane, the orchestrator's strip (`talk.js`) and the foot
// bar under it — every account's limits and what today came to — and the three screens down
// the right (`tabsOf`), at every size. On a phone the same parts are stacked.
// Built once and patched, never rebuilt.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { whenSaid } from '../figures.js'
import { icon } from '../icons.js'
import { deliver } from './acts.js'
import { accountsSaid, extensionsSaid, footFits, machineSaid, todaySaid } from './foot.js'
import { button } from './make.js'
import { MORE } from './phone-drawer.js'
import { filtered, filterSaid, HOME, onPlain, pathOf } from './place.js'

/** The key that opens Find and every act: ⌘K where the keyboard has one, else Ctrl K. */
export const FIND_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
  ? '⌘K'
  : 'Ctrl K'

/**
 * The screens: the Inbox, the threads, the agents, the conversation with Tade, and
 * Settings, lit on the machine's screens but not on the drawer's others
 * (`MORE`). `also` are the views each is lit on.
 * The rail down the right has the first four at every size, and stands in a
 * Duo's right strip where there is one (`asideOf`); the drawer has all four.
 */
const TABS = [
  { key: 'you', word: 'Inbox', icon: 'inbox', count: true },
  { key: 'threads', word: 'Threads', icon: 'hash' },
  {
    key: 'agents',
    word: 'Agents',
    icon: 'queue',
    also: ['project', 'terminals', 'timeline', 'changes', 'commits', 'checks', 'reviews', 'files'],
  },
  { key: 'tade', word: 'Tade', icon: 'talk' },
  { key: 'settings', word: 'Settings', icon: 'more', plain: true },
]

export function frameOf(ctx) {
  const top = topOf(ctx)
  const tabs = tabsOf(
    ctx,
    TABS.filter((tab) => tab.key !== 'settings'),
  )
  const drawerTabs = tabsOf(ctx, TABS)
  const foot = footOf(ctx)
  const bars = el('div', { class: 'bars', attrs: { role: 'status' } })
  const list = el('section', { class: 'list', attrs: { 'aria-label': 'Inbox' } })
  const head = el('header', { class: 'lh' })
  const title = el('h1')
  const count = el('span', { class: 'lh-n' })
  const outside = el('p', { class: 'quiet outside-need' })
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
  into(head, title, count)
  into(list, head, tools, outside)
  const announce = el('p', { class: 'sr-only', attrs: { 'aria-live': 'polite' } })

  return {
    top,
    tabs,
    drawerTabs,
    foot,
    bars,
    list,
    announce,
    update(view) {
      const { place } = view
      textIn(title, 'Inbox')
      textIn(count, view.all.need > 0 ? String(view.all.need) : '')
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
      top.update(view)
      tabs.update(view)
      drawerTabs.update(view)
      foot.update(view)
      barsIn(bars, view.bars)
    },
  }
}

/** A link to a place on the page, opened in it unless a new tab was asked for. */
function placeLink(ctx, klass, go) {
  const link = el('a', { class: klass })
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    go()
  })
  return link
}

/** Along the top: the phone's drawer mark, the project tabs, and Find. */
function topOf(ctx) {
  const node = el('header', { class: 'top' })
  const here = el('div', { class: 'top-here' })
  const brand = el('span', { class: 'brand', attrs: { 'aria-hidden': 'true' } })
  const name = el('span', { class: 'top-name' })
  const logo = el('button', {
    class: 'phone-brand',
    attrs: {
      type: 'button',
      'aria-label': 'Open machines and screens',
      'aria-haspopup': 'dialog',
      'aria-controls': 'phone-drawer',
    },
  })
  into(logo, el('span', { class: 'brand', attrs: { 'aria-hidden': 'true' } }))
  logo.addEventListener('click', () => ctx.openSheet())
  into(here, brand, name, logo)
  const slot = el('div', { class: 'top-tabs' })
  // On the Inbox, in the tabs' place: it is every project's, so none is lit.
  const inbox = el('div', { class: 'top-inbox' })
  into(inbox, el('span', { text: 'Inbox' }), el('span', { class: 'quiet', text: 'every project' }))
  const find = button('Find or do anything', {
    kind: 'find-press',
    icon: 'search',
    key: FIND_KEY,
    does: () => ctx.find(),
  })
  into(node, here, slot, inbox, find)
  return {
    node,
    /** Where the project tabs go (`agents.js`'s `projectTabsOf`). */
    slot,
    /** Where the wide machine pill goes, beside the name. */
    here,
    /** The phone's drawer press; boot returns focus here when the drawer closes. */
    logo,
    update(view) {
      textIn(name, view.machine ?? '')
      const waiting = view.all?.need ?? 0
      classOn(logo, 'hot', waiting > 0)
      const said =
        waiting > 0 ? `Open machines and screens, ${waiting} waiting` : 'Open machines and screens'
      if (logo.getAttribute('aria-label') !== said) logo.setAttribute('aria-label', said)
    },
  }
}

/**
 * One set of the screen links: the rail down the right, or the drawer's. The
 * Agents link goes back where the agents were last left (`view.agentsAt`).
 */
function tabsOf(ctx, shown) {
  const node = el('nav', { class: 'tabs', attrs: { 'aria-label': 'Screens' } })
  const links = shown.map((tab) => {
    const link = placeLink(ctx, 'tab', () => ctx.screen(tab.key))
    link.setAttribute('aria-label', tab.word)
    into(link, icon(tab.icon), el('span', { text: tab.word }), el('span', { class: 'n' }))
    return link
  })
  const talks = talksList(ctx)
  into(
    node,
    ...links.flatMap((link, at) => (shown[at].key === 'tade' ? [link, talks.node] : [link])),
  )
  return {
    node,
    update(view) {
      const several = (view.talks?.length ?? 0) > 0
      talks.update(view)
      for (const [at, tab] of shown.entries()) {
        const link = links[at]
        // Several orchestrators are listed by name in its place.
        if (tab.key === 'tade') link.hidden = several
        const now = view.place.view
        const on =
          now === tab.key ||
          (tab.also ?? []).includes(now) ||
          (tab.plain === true && onPlain(view.place) && !MORE.includes(now))
        classOn(link, 'on', on)
        if (on) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
        const n = tab.count === true ? view.all.need : 0
        classOn(link, 'hot', tab.count === true && n > 0)
        textIn(link.lastChild, n > 0 ? String(n) : '')
        const said = `${tab.word}${n > 0 ? ` ${n}` : ''}`
        if (link.getAttribute('aria-label') !== said) link.setAttribute('aria-label', said)
        const href =
          tab.key === 'agents' && view.agentsAt
            ? view.agentsAt
            : pathOf({ ...HOME, view: tab.key, project: view.place.project })
        if (link.getAttribute('href') !== href) link.setAttribute('href', href)
      }
    },
  }
}

/**
 * The orchestrators by name, Tade's first, where there are several (`talks.js`): each opens its
 * conversation and moves no project. One that said something nobody has looked at has a dot.
 */
export function talksList(ctx) {
  const node = el('div', {
    class: 'talks',
    attrs: { role: 'group', 'aria-label': 'Orchestrators' },
  })
  node.hidden = true
  return {
    node,
    update(view) {
      const all = view.talks ?? []
      node.hidden = all.length === 0
      const looking = view.place.view === 'tade' && view.place.task === null
      const href = pathOf({ ...HOME, view: 'tade', project: view.place.project })
      keyed(
        node,
        all,
        (one) => one.id ?? 'own',
        (one) => {
          const link = placeLink(ctx, 'tab talk-tab', () => ctx.talkWith(one.id))
          return into(link, icon('talk'), el('span', { class: 'talk-name' }), el('i'))
        },
        (link, one) => {
          textIn(link.children[1], one.name)
          if (link.getAttribute('href') !== href) link.setAttribute('href', href)
          classOn(link, 'on', looking && one.on)
          classOn(link, 'in-front', one.on)
          classOn(link, 'fresh', one.fresh)
          classOn(link, 'busy', one.busy)
          if (looking && one.on) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
          const said = `${one.name}${one.busy ? ', answering' : one.fresh ? ', something new' : ''}`
          if (link.getAttribute('aria-label') !== said) link.setAttribute('aria-label', said)
          if (link.title !== said) link.title = said
        },
      )
    },
  }
}

/** The least width a right-hand strip needs to hold the screens' rail. */
export const ASIDE_PX = 56

/**
 * How wide a strip down the right the screen links may stand in, else 0: a
 * right inset well past the left one (a phone on its side has both alike), or
 * a narrow second segment beside the page (a fold's halves are both wide).
 */
export function asideOf({ left = 0, right = 0, segments = [] } = {}) {
  if (right >= ASIDE_PX && right - left >= ASIDE_PX / 2) return Math.round(right)
  if (segments.length === 2) {
    const [one, two] = segments
    const beside = Math.abs(one.top - two.top) < 1 && two.left > one.left
    if (beside && two.width >= ASIDE_PX && two.width * 3 < one.width) return Math.round(two.width)
  }
  return 0
}

/** The foot's own padding and the gaps between its parts (`frame.css`). */
const FOOT_GAPS = 8 * 12

/**
 * The foot bar: one line of figures — every account's limits, or how many had
 * no room (`footFits`), what the extensions keep there, today `≈ at list`
 * and billed, with a warning where this page is not live. No buttons but a Stop
 * for each job the orchestrator left running: the screens are the rail's,
 * Settings the drawer's. What does not fit is given up from the middle
 * (`frame.css`), never wrapped onto a second line.
 */
function footOf(ctx) {
  const node = el('footer', { class: 'footbar' })
  const bg = el('span')
  const meters = el('div', { class: 'fb-meters' })
  // The accounts with no room here, counted: the way to all of them.
  const more = el('a', { class: 'fb-more', attrs: { href: pathOf({ ...HOME, view: 'usage' }) } })
  // What the extensions keep there, Jev's among them, then the machine's own figures.
  const extensions = el('div', { class: 'fb-ext' })
  const machine = el('a', {
    class: 'fb-machine',
    attrs: {
      href: pathOf({ ...HOME, view: 'machine' }),
      title: 'This machine: processors busy, memory used',
    },
  })
  const grow = el('span', { class: 'fb-grow' })
  const money = el('a', {
    class: 'fb-money',
    attrs: {
      href: pathOf({ ...HOME, view: 'usage' }),
      title: 'Today: every turn at list price, subscriptions included; billed is keys only',
    },
  })
  const list = el('span', { class: 'fb-list' })
  const billed = el('span', { class: 'fb-billed' })
  into(money, list, billed)
  const live = el('span', { class: 'fb-live' })
  into(node, meters, more, grow, bg, extensions, machine, money, live)
  return {
    node,
    update(view) {
      keyed(
        extensions,
        extensionsSaid(view.foot),
        (one) => one.key,
        (one) =>
          el('a', {
            class: 'fb-x',
            attrs: { href: pathOf({ ...HOME, view: 'extensions' }), title: one.key },
          }),
        (item, one) => {
          textIn(item, one.said)
          const cls = `fb-x is-${one.tone}`
          if (item.className !== cls) item.className = cls
        },
      )
      // What the orchestrator left running: each a Stop (`quit`).
      keyed(
        bg,
        view.background ?? [],
        (one) => one.id,
        (one) =>
          button(`■ ${one.what}`, {
            does: () =>
              deliver(ctx, 'quit', {
                machine: 'here',
                job: one.id,
                was: 'running',
                key: keyOf(),
                rev: ctx.revOf(),
              }).then((came) => ctx.announce(came.said)),
          }),
        () => {},
      )
      const host = machineSaid(view.host)
      machine.hidden = host === null
      if (host !== null) {
        textIn(machine, host.said)
        classOn(machine, 'is-need', host.tone === 'need')
      }
      // When Tade last started, so a reload can be seen to have taken.
      const tip = startedTip(view.openedAt, view.now)
      if (machine.title !== tip) machine.title = tip
      const today = todaySaid(view.today)
      textIn(list, today.list)
      textIn(billed, today.billed)
      list.hidden = today.list === ''
      billed.hidden = today.billed === ''
      money.hidden = today.list === '' && today.billed === ''
      textIn(live, view.live)
      live.hidden = view.live === ''
      // Last: what the others leave of the line is the accounts'. What the
      // extensions keep goes before any account does, the machine's before the last.
      const accounts = accountsSaid(view.limits, view.now)
      const fitted = () => {
        const taken = [bg, extensions, machine, money, live].reduce(
          (all, one) => all + one.offsetWidth,
          0,
        )
        return footFits(accounts, node.clientWidth - taken - FOOT_GAPS)
      }
      extensions.hidden = false
      let fits = fitted()
      let tight = false
      if (fits.more > 0) {
        extensions.hidden = true
        fits = fitted()
      }
      if (fits.more > 0 && fits.shown.length === 0) {
        machine.hidden = true
        fits = fitted()
        // It made room for none: back, unless the line is too long with it.
        if (fits.shown.length === 0) {
          machine.hidden = host === null
          tight = true
        }
      }
      metersIn(meters, fits)
      more.hidden = fits.more === 0
      textIn(
        more,
        fits.shown.length === 0
          ? `${fits.more} ${fits.more === 1 ? 'account' : 'accounts'}`
          : `+${fits.more} more ${fits.more === 1 ? 'account' : 'accounts'}`,
      )
      if (tight && node.scrollWidth > node.clientWidth) machine.hidden = true
    },
  }
}

/** The accounts in the foot that `footFits` gave room to. */
function metersIn(meters, fits) {
  keyed(
    meters,
    fits.shown,
    (one) => one.key,
    () => into(el('span', { class: 'meter' }), el('span', { class: 'm-name' }), el('span')),
    (item, one) => {
      const [name, parts] = item.children
      textIn(name, one.name)
      keyed(
        parts,
        one.parts,
        (part) => part.label,
        () =>
          into(
            el('span'),
            el('span', { class: 'm-label' }),
            el('b', { class: 'm-used' }),
            el('span', { class: 'm-reset' }),
          ),
        (node, part) => {
          const [label, used, reset] = node.children
          node.className = `m-part is-${part.tone}`
          textIn(label, part.label === '' ? '' : `${part.label} `)
          textIn(used, part.said)
          textIn(reset, one.times && part.resets !== '' ? `, ${part.resets}` : '')
        },
      )
      // Whole on the pointer, where there was no room to say when each resets.
      const said = one.parts
        .map((part) =>
          [`${part.label} ${part.said}`.trim(), part.resets].filter(Boolean).join(', '),
        )
        .join('; ')
      if (item.title !== said) item.title = said
    },
  )
}

/** The machine figure's tip: what it shows, and when Tade last started (a reload starts it again). */
export function startedTip(openedAt, now) {
  const said = 'This machine: processors busy, memory used'
  return typeof openedAt === 'string' && openedAt !== ''
    ? `${said}. Tade started ${whenSaid(openedAt, now)}`
    : said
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
