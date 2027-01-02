// What stands around everything else, as the window's own regions: the rail
// (`rail.js`), the project tabs along the top with Find, the agents sidebar
// (`agents.js`), the pane, the orchestrator's strip (`talk.js`) and the foot
// bar under it — one account's limits at a time and what today came to — and the five screens down
// the right (`tabsOf`), at every size. On a phone the same parts are stacked.
// Built once and patched, never rebuilt.

import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { whenSaid } from '../figures.js'
import { icon } from '../icons.js'
import { deliver } from './acts.js'
import {
  accountIn,
  accountSpoken,
  accountsSaid,
  backgroundSaid,
  extensionsSaid,
  footFits,
  machineSaid,
  todaySaid,
} from './foot.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { footOn } from './phone-drawer.js'
import { EVERY_TODO, filtered, filterSaid, HOME, pathOf } from './place.js'
import { PLAIN_WORDS } from './plain.js'

/** The key that opens Find and every act: ⌘K where the keyboard has one, else Ctrl K. */
export const FIND_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
  ? '⌘K'
  : 'Ctrl K'

/**
 * The screens: the Inbox, Threads, every To-do, Agents and the conversation with Tade
 * (`also` are the views each is lit on). Down the right on a wide screen, and
 * standing in a Duo's right strip where there is one (`asideOf`); a floating bar
 * along the bottom on a narrow one (`phone.css`). The drawer has them too, and
 * Usage, Extensions and Settings at its foot (`phone-drawer.js`). Nothing else
 * is a place here: Groups, Projects and Accounts are Settings' (`settings-home.js`),
 * reached by the foot bar's Settings icon as the native app's strip reaches its own (`footOf`).
 */
const TABS = [
  { key: 'you', word: 'Inbox', icon: 'inbox', count: true },
  { key: 'threads', word: 'Threads', icon: 'hash' },
  { key: 'todos', word: 'To-do', icon: 'todo', count: 'todos' },
  {
    key: 'agents',
    word: 'Agents',
    icon: 'queue',
    count: 'agents',
    also: [
      'project',
      'plan',
      'terminals',
      'timeline',
      'changes',
      'commits',
      'checks',
      'reviews',
      'files',
    ],
  },
  { key: 'tade', word: 'Tade', icon: 'talk' },
]

/** Whether a screen is one of Agents', for the press that leads to them wherever it stands. */
export const onAgents = (view) => {
  const agents = TABS.find((one) => one.key === 'agents')
  return view === 'agents' || agents.also.includes(view)
}

/** What the Tade screen's link is called where there are several: a word the narrow rail has room for. */
export function frameOf(ctx) {
  const top = topOf(ctx)
  const tabs = tabsOf(ctx, TABS)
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
      const saidAs = filterSaid(place)
      textIn(pick.querySelector('.btn-words'), saidAs)
      // Cut to one line by its width: the whole of it on hover.
      if (pick.title !== saidAs) pick.title = saidAs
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

/** What the top says in place of the tabs on a cross-project place (`crossPlace`). */
const CROSS_WORDS = {
  you: 'Inbox',
  threads: 'Threads',
  tade: 'Tade',
  docs: 'Documents',
  todos: 'To-do',
  machine: 'This machine',
  projects: 'Projects',
  terminals: 'Terminals',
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
  // On a cross-project place, the tabs' place says only what is open, so no project is lit.
  const inbox = el('div', { class: 'top-inbox' })
  const where = el('span', { text: 'Inbox' })
  into(inbox, where)
  const find = button('Find or do anything', {
    kind: 'find-press',
    icon: 'search',
    key: FIND_KEY,
    does: () => ctx.find(),
  })
  into(node, here, inbox, slot, find)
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
      // One of several orchestrators is by its name, its projects the tabs beside it (`boot.js`).
      const tade = view.place?.view === 'tade' ? view.talks?.find((one) => one.on) : undefined
      textIn(
        where,
        tade?.name ??
          CROSS_WORDS[view.place?.view] ??
          PLAIN_WORDS[view.place?.view]?.name ??
          'Inbox',
      )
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
    const link = placeLink(ctx, `tab tab-${tab.key}`, () => ctx.screen(tab.key))
    link.setAttribute('aria-label', tab.word)
    // The space is a text node, not layout: axe and a screen reader read the
    // same `Inbox 3` as the label, while flex ignores the whitespace itself.
    into(link, icon(tab.icon), el('span', { text: tab.word }), ' ', el('span', { class: 'n' }))
    return link
  })
  // The orchestrators are never listed under Tade here: they are the conversation's tabs (`talks.js`).
  into(node, ...links)
  return {
    node,
    update(view) {
      for (const [at, tab] of shown.entries()) {
        const link = links[at]
        const now = view.lit ?? view.place.view
        const on = now === tab.key || (tab.also ?? []).includes(now)
        classOn(link, 'on', on)
        if (on) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
        // `todos` is null where how many are open is not known, which is drawn as no count.
        const n = tab.count === true ? view.all.need : (view[tab.count] ?? 0)
        classOn(link, 'hot', tab.count === true && n > 0)
        // Agents and To-do wear the same neutral badge Terminals introduced, not the Inbox's attention colour.
        classOn(link.lastChild, 'terminal-count', typeof tab.count === 'string')
        link.lastChild.hidden = n <= 0
        textIn(link.lastChild, n > 0 ? String(n) : '')
        const said = `${tab.word}${n > 0 ? ` ${n}` : ''}`
        if (link.getAttribute('aria-label') !== said) link.setAttribute('aria-label', said)
        const href =
          tab.key === 'agents' && view.agentsAt
            ? view.agentsAt
            : pathOf({
                ...HOME,
                view: tab.key,
                at: tab.key === 'todos' ? EVERY_TODO : '',
                project: view.place.project,
              })
        if (link.getAttribute('href') !== href) link.setAttribute('href', href)
      }
    },
  }
}

/** The background jobs' sheet and its rules, read the first time a count of them is pressed (`jobs-sheet.js`, `jobs.css`). */
let jobsSheet = null
export function openJobs(ctx) {
  jobsSheet ??= Promise.all([
    import('./jobs-sheet.js'),
    sheetRead('jobs-sheet-rules', 'jobs.css'),
  ]).then(([{ jobsSheetOf }]) => jobsSheetOf(ctx))
  jobsSheet.then(
    (sheet) => sheet.open(ctx.store(), Date.now()),
    (err) => {
      jobsSheet = null
      ctx.announce(`The list of background jobs could not be opened: ${err}`)
    },
  )
}

/** Kept in step with the page while the sheet is open, once it has been read. */
export function jobsUpdate(ctx) {
  jobsSheet?.then((sheet) => sheet.update(ctx.store(), Date.now()))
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

/**
 * Whether a screen is a pocket foldable's, open or closed: near square, where a
 * phone's is twice as tall as it is wide. An iPhone Duo's are 466 × 678 and
 * 669 × 951; the squarest phone is 375 × 667, and an iPad mini is 744 across.
 */
export function foldScreen({ width = 0, height = 0 } = {}) {
  const short = Math.min(width, height)
  return short > 0 && short <= 720 && short / Math.max(width, height) > 0.62
}

/**
 * Whether this is a screen held in one hand — a phone either way up, a Duo
 * closed or open — and never a tablet or a desk: touched, and no more than
 * 720px on its short side (an iPad mini is 744), or with a Duo's rail
 * (`railRight`). The screen's own shape, never the page's width: a tablet's
 * narrow window is still a tablet's.
 */
export function pocketScreen({ coarse = false, right = false, screen = {} } = {}) {
  const short = Math.min(screen?.width ?? 0, screen?.height ?? 0)
  return coarse && (right || (short > 0 && short <= 720))
}

/**
 * Whether the screens stand down the right even on a narrow screen: a Duo,
 * never a phone. Its strip down the right (`asideOf`'s width), its two screens
 * one above the other, or its screen's own shape: iOS says no segments and no
 * inset there (measured on 27.2: the strip is outside the page, every inset 0),
 * and after a fold `screen` may still be the other display's, which is a
 * foldable's too. Never the page's width: a Duo closed and a large phone are the
 * same, and a phone gets the floating bar along the bottom (`phone.css`).
 */
export function railRight(aside, segments = [], screen = {}) {
  if (aside > 0 || foldScreen(screen)) return true
  if (segments.length !== 2) return false
  const [one, two] = segments
  return Math.abs(one.left - two.left) < 1 && two.top > one.top
}

/**
 * Whether Terminals belongs in the drawer rather than beside the orchestrator.
 * A phone or a Duo is `pocketScreen`'s one answer, from the same pointer, rail
 * and screen shape as the rest of the page. A fine-pointer window no wider than
 * COMPACT's 1100px also gets the drawer, rather than a collapsed orchestrator
 * with tabs beside it; a wide fine window is not a pocket just for its short edge.
 */
export function terminalsInDrawer({ coarse = false, right = false, screen = {} } = {}) {
  if (pocketScreen({ coarse, right, screen })) return true
  const { width = 0 } = screen
  return !coarse && width > 0 && width <= 1100
}

/**
 * The foot bar: one line of figures — one account's limits as two bars, ‹ ›
 * stepping through the others, what the extensions keep there, today `≈ at
 * list` and billed, with a warning where this page is not live. The usage is
 * the one place for it: resting on it, focusing it or tapping it opens a card
 * over the foot with each limit's reset and the tokens by model
 * (`foot-card.js`, read the first time). No buttons but those and a Stop for
 * each job the orchestrator left running, and at its end Extensions and Settings —
 * Groups, Projects and Accounts among Settings — as the native app's strip has it: the
 * screens are the rail's, and a narrow page, which has no foot bar, has Settings
 * at the drawer's foot. What does not fit is given up whole (`footFits`), never
 * wrapped onto a second line or cut into its neighbour. Without a connection,
 * only the warning and the two page links stay: every figure came from the last
 * snapshot and cannot be asked again until the stream returns.
 */
function footOf(ctx) {
  const node = el('footer', { class: 'footbar' })
  // What the orchestrator left running: its count, as the window's strip says
  // it, with each job's age on its card, then a Stop for each.
  const bg = el('span', { class: 'fb-bg' })
  const bgCount = el('button', {
    class: 'fb-bg-n',
    attrs: { type: 'button', 'aria-haspopup': 'dialog' },
  })
  bgCount.addEventListener('click', () => openJobs(ctx))
  const bgStops = el('span', { class: 'fb-bg-stops' })
  into(bg, bgCount, bgStops)
  const plan = planOf(ctx)
  // What the extensions keep there, Jev's among them, then the machine's own figures.
  const extensions = el('div', { class: 'fb-ext' })
  const machine = el('a', {
    class: 'fb-machine',
    attrs: {
      href: pathOf({ ...HOME, view: 'machine' }),
      title: 'This machine: processors busy, memory used, disk free',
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
  // Extensions, then Settings, together at the end: this foot bar is their one desk home.
  // Named by `aria-label` alone, with no `title`: nothing pops up over the foot.
  const [plug, gear] = [
    ['extensions', 'extensions', 'Extensions'],
    ['settings', 'settings', 'Settings'],
  ].map(([view, glyph, word]) => {
    const link = el('a', {
      class: `fb-set fb-${view}`,
      attrs: { href: pathOf({ ...HOME, view }), 'aria-label': word },
    })
    link.append(icon(glyph))
    return link
  })
  const tools = into(el('span', { class: 'fb-tools' }), plug, gear)
  into(node, plan.node, grow, bg, extensions, machine, money, live, tools)
  const offline = new Set([plan.node, bg, extensions, machine, money])
  const pieces = [
    { node: plan.node, priority: 50 },
    { node: grow, priority: 0, fixed: true },
    { node: bg, priority: 40 },
    { node: extensions, priority: 10 },
    { node: machine, priority: 30 },
    { node: money, priority: 20 },
    { node: live, priority: 70 },
    { node: tools, priority: 60 },
  ]
  let connected = true
  /** Measure every piece whole, then give up whole pieces until the row fits. */
  const fit = () => {
    for (const one of pieces) classOn(one.node, 'fb-cut', false)
    if (!connected) for (const one of pieces) classOn(one.node, 'fb-cut', offline.has(one.node))
    const style = globalThis.getComputedStyle?.(node)
    const pixels = (value) => Number.parseFloat(value ?? '') || 0
    const room = node.clientWidth - pixels(style?.paddingLeft) - pixels(style?.paddingRight)
    const gap = pixels(style?.columnGap)
    const measured = pieces.map((one) => ({
      ...one,
      shown: one.fixed === true || (!one.node.hidden && (connected || !offline.has(one.node))),
      width: one.fixed === true ? 0 : one.node.getBoundingClientRect().width || 0,
    }))
    // A still has no layout: every measurement is nought. Its picture keeps the
    // pieces the stylesheet draws; a browser's ResizeObserver calls this again
    // as soon as it has a width. A real zero-width row, with pieces measured,
    // still gives every one of them up whole.
    if (node.clientWidth <= 0 && measured.every((one) => one.width === 0)) return
    const kept = footFits(measured, room, gap)
    for (const [at, one] of pieces.entries()) classOn(one.node, 'fb-cut', !kept[at])
  }
  if (typeof globalThis.ResizeObserver === 'function')
    new globalThis.ResizeObserver(fit).observe(node)
  return {
    node,
    fit,
    /** Settings: lit, and said as the page, on every screen that is Settings'. */
    gear,
    /** Extensions' press, beside it: lit on its own page. */
    plug,
    update(view) {
      connected = view.connected !== false
      classOn(node, 'is-offline', !connected)
      const now = view.place?.view ?? ''
      for (const [link, lit] of [
        [gear, footOn('settings', now)],
        [plug, footOn('extensions', now)],
      ]) {
        classOn(link, 'on', lit)
        if (lit) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
      }
      const extensionRows = extensionsSaid(view.foot)
      extensions.hidden = extensionRows.length === 0
      keyed(
        extensions,
        extensionRows,
        (one) => one.key,
        (one) =>
          el('a', {
            class: 'fb-x',
            attrs: { href: pathOf({ ...HOME, view: 'extensions' }), title: one.key },
          }),
        (item, one) => {
          textIn(item, one.said)
          if (item.title !== one.tip) item.title = one.tip
          const cls = `fb-x is-${one.tone}`
          if (item.className !== cls) item.className = cls
        },
      )
      // What the orchestrator left running: counted, then each a Stop (`quit`).
      const jobs = backgroundSaid(view.background, view.now)
      bg.hidden = jobs === null
      textIn(bgCount, jobs?.said ?? '')
      if (bgCount.title !== (jobs?.tip ?? '')) bgCount.title = jobs?.tip ?? ''
      jobsUpdate(ctx)
      keyed(
        bgStops,
        view.background ?? [],
        (one) => one.id,
        (one) =>
          button('■', {
            kind: 'bare fb-stop',
            label: `Stop ${one.what}`,
            does: () =>
              deliver(ctx, 'quit', {
                machine: 'here',
                job: one.id,
                was: 'running',
                key: keyOf(),
                rev: ctx.revOf(),
              }).then((came) => ctx.announce(came.said)),
          }),
        (stop, one) => {
          if (stop.title !== `Stop ${one.what}`) stop.title = `Stop ${one.what}`
        },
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
      plan.update(accountsSaid(view.limits, view.now), view.now, connected)
      fit()
    },
  }
}

/** One limit's bar: its window, the share drawn, and the share. */
const barNode = () =>
  into(
    el('span', { class: 'm-part' }),
    el('span', { class: 'm-label' }),
    into(el('span', { class: 'm-track', attrs: { 'aria-hidden': 'true' } }), el('i')),
    el('b', { class: 'm-used' }),
  )

/** A bar as `barNode` made it, for one limit; the card draws its own the same way. */
export function barIn(node, part) {
  const [label, track, used] = node.children
  const klass = `m-part is-${part.tone}`
  if (node.className !== klass) node.className = klass
  textIn(label, part.label)
  textIn(used, part.said)
  const width = `${Math.min(100, part.used ?? 0)}%`
  if (track.firstChild.style.width !== width) track.firstChild.style.width = width
  const title = [`${part.label} ${part.spoken}`.trim(), part.resets].filter(Boolean).join(', ')
  if (node.title !== title) node.title = title
}

/**
 * The foot's usage: one account, its limits as bars and no words, ‹ › either
 * side to step round the others where there are several (← → too, while it
 * has the focus), starting on the fullest. What the words used to say is the
 * screen reader's (`accountSpoken`) and the card's.
 */
function planOf(ctx) {
  const node = el('div', {
    class: 'fb-plan',
    attrs: { role: 'group', 'aria-label': 'Usage' },
  })
  const step = (by, label, words) =>
    el('button', {
      class: 'fb-step',
      text: words,
      attrs: { type: 'button', 'aria-label': label, 'data-by': String(by) },
    })
  const back = step(-1, 'Previous account', '‹')
  const next = step(1, 'Next account', '›')
  const name = el('span', { class: 'm-name' })
  const bars = el('span', { class: 'm-bars' })
  const spoken = el('span', { class: 'sr-only' })
  const press = into(
    el('button', {
      class: 'fb-acct',
      attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
    }),
    name,
    bars,
    spoken,
  )
  into(node, back, press, next)
  let accounts = []
  let chosen = null
  let now = 0
  let connected = true
  /** The card (`foot-card.js`): read the first time the usage is rested on, focused or tapped. */
  let card = null
  const draw = () => {
    const one = accountIn(accounts, chosen)
    node.hidden = one === null || !connected
    if (!connected) card?.close?.()
    if (one === null) return
    chosen = one.key
    back.hidden = accounts.length < 2
    next.hidden = accounts.length < 2
    textIn(name, one.name)
    keyed(bars, one.parts, (part) => part.label, barNode, barIn)
    textIn(spoken, accountSpoken(one))
    card?.update?.()
  }
  const stepBy = (by) => {
    const one = accountIn(accounts, chosen, by)
    if (one === null) return
    chosen = one.key
    draw()
    ctx.announce(accountSpoken(one))
  }
  const wake = (event) => {
    if (!connected || card !== null || event.target?.closest?.('.fb-step')) return
    card = 'reading'
    const wanted = event.type
    Promise.all([import('./foot-card.js'), sheetRead('foot-card-sheet', 'foot-card.css')]).then(
      ([{ cardOn }]) => {
        card = cardOn(node, press, {
          step: stepBy,
          view: () => ({ accounts, chosen, store: ctx.store(), now }),
        })
        if (connected) card.wake(wanted)
      },
      (err) => {
        card = null
        ctx.announce(`Usage could not be read (${err?.message ?? err}).`)
      },
    )
  }
  for (const type of ['mouseenter', 'focusin', 'click']) node.addEventListener(type, wake)
  node.addEventListener('click', (event) => {
    const by = event.target?.closest?.('.fb-step')?.getAttribute('data-by')
    if (by) stepBy(Number(by))
  })
  node.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    stepBy(event.key === 'ArrowLeft' ? -1 : 1)
  })
  return {
    node,
    update(next, at, online = true) {
      accounts = next
      now = at
      connected = online
      draw()
    },
  }
}

/** The machine figure's tip: what it shows, and when Tade last started (a reload starts it again). */
export function startedTip(openedAt, now) {
  const said = 'This machine: processors busy, memory used, disk free'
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
