// The screens that take the pane whole: the Queue, the Projects, and one
// project. Each is built once and patched from one view (`work.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { docsScreen } from './docs-screen.js'
import { listOf } from './list.js'
import { button, markOf, topHeading } from './make.js'
import {
  filtered,
  filterSaid,
  HOME,
  machineNamed,
  pathOf,
  shellPlace,
  TREE_VIEWS,
} from './place.js'
import { PLAIN_VIEWS } from './plain.js'
import { plainScreen } from './plain-screen.js'
import { addPart, headOf, queuePart } from './queue-part.js'
import { shellScreen } from './shell-screen.js'
import { projectChecks, treeLinks, treeScreen } from './tree-screen.js'
import {
  agentsSaid,
  countsSaid,
  hostsOf,
  parts,
  projectsView,
  projectView,
  queuesOf,
} from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** The screens drawn here, by their word in the address. */
export const PANE_VIEWS = [
  'queue',
  'projects',
  'project',
  'docs',
  'terminals',
  ...TREE_VIEWS,
  ...PLAIN_VIEWS,
]

/** The screen that draws each: a tree's five are one, and so are the plain ones. */
const DRAWN = ['queue', 'projects', 'project', 'docs', 'terminals', 'tree', 'plain']
const drawnBy = (view) =>
  TREE_VIEWS.includes(view) ? 'tree' : PLAIN_VIEWS.includes(view) ? 'plain' : view

export function screensOf(ctx) {
  const node = el('main', { class: 'pane screen-pane', attrs: { tabindex: '-1' } })
  const screens = {
    queue: queueScreen(ctx),
    projects: projectsScreen(ctx),
    project: projectScreen(ctx),
    docs: docsScreen(ctx, shellOf('docs-screen', 'Documents'), filterBar(ctx)),
    terminals: shellScreen(ctx, shellOf('terminals-screen', 'Terminals', backPress(ctx))),
    tree: treeScreen(ctx, shellOf('tree-screen', '')),
    plain: plainScreen(ctx, shellOf('plain-screen', '', backPress(ctx))),
  }
  into(node, ...DRAWN.map((key) => screens[key].node))
  let now = 'queue'
  return {
    node,
    /** `{ store, rows, place, now, alone }`, drawn only where one of these is the screen. */
    update(view) {
      now = drawnBy(view.place.view)
      if (now !== 'terminals') screens.terminals.close()
      if (now !== 'tree') screens.tree.close()
      if (now !== 'plain') screens.plain.close()
      for (const key of DRAWN) screens[key].node.hidden = key !== now
      screens[now].update(view)
      topHeading(screens[now].title, view.alone)
    },
    type: () => screens[now].type?.(),
    /** The one press a screen is for: a merge, a run of the checks. */
    press: () => screens[now].press?.(),
    /** Nothing here is on the screen: nothing is read on. */
    rest() {
      screens.terminals.close()
      screens.tree.close()
      screens.plain.close()
    },
    /** Up and down from nowhere: the first row there is. */
    move(by) {
      const found = [
        ...screens[now].node.querySelectorAll(
          'a.row, .qm, a.prow, .file-fold, .ck b a, .entry a, .plain-row a, .plain-row button',
        ),
      ]
      const rows = found.filter((one) => one.closest('[hidden]') === null)
      const at = rows.indexOf(document.activeElement)
      const to = rows[at === -1 ? 0 : at + by]
      to?.focus()
      to?.scrollIntoView({ block: 'nearest' })
    },
    /** Pause or resume one project's queue, for Find. */
    turn: (host, change) => pressOn(ctx, host, 'queues', { change }),
  }
}

/** The way out of a screen that is not one of the five. */
const backPress = (ctx) =>
  button('', { kind: 'bare back', icon: 'back', label: 'Back', does: () => ctx.back() })

/** A screen: a head with its name and counts, a column that scrolls, and a dock. */
function shellOf(klass, words, back) {
  const node = el('div', { class: `screen ${klass}` })
  const head = el('header', { class: 'mh' })
  const title = el('h2', { text: words })
  const sub = el('span', { class: 'sub' })
  const acts = el('div', { class: 'acts' })
  if (back !== undefined) into(head, back)
  into(head, title, sub, acts)
  const scroll = el('div', { class: 'scroll', attrs: { tabindex: '0', role: 'region' } })
  scroll.setAttribute('aria-label', words)
  const col = el('div', { class: 'col work' })
  into(scroll, col)
  into(node, head, scroll)
  return { node, head, title, sub, acts, scroll, col }
}

/** What is filtered, and the way out of it: the list's own, over a screen that has no list beside it. */
function filterBar(ctx) {
  const node = el('div', { class: 'tools' })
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
  into(node, pick, clear)
  return {
    node,
    update(place) {
      textIn(pick.querySelector('.btn-words'), filterSaid(place))
      classOn(pick, 'is-on', filtered(place))
      clear.hidden = !filtered(place)
    },
  }
}

const projectPath = (place, name) =>
  pathOf({ ...place, view: 'project', project: name, task: null, machine: '' })

// ── the queue ───────────────────────────────────────────────────────────────

function queueScreen(ctx) {
  const shell = shellOf('queue-screen', 'Queue')
  const bar = filterBar(ctx)
  into(shell.acts, bar.node)
  const held = el('div', { class: 'parts' })
  const none = el('p', { class: 'empty' })
  const away = el('p', { class: 'quiet' })
  into(shell.col, held, none, away)
  let hosts = []
  const add = addPart(ctx, () => hosts, true)
  into(shell.node, add.node)
  return {
    node: shell.node,
    title: shell.title,
    type: () => add.type(),
    update({ store, rows, place, now }) {
      const all = queuesOf(store, rows, place, now)
      // Only where a press goes: another machine takes work at its own screen.
      // What has a queue is first, as that is where more is most likely to go.
      const queued = new Set(all.views.map((view) => view.key))
      hosts = hostsOf(store, place)
        .filter((host) => standingOn(host, 'add', ctx.session()).kind === 'yes')
        .sort((a, b) => Number(queued.has(b.key)) - Number(queued.has(a.key)))
      bar.update(place)
      textIn(shell.sub, countsSaid(all))
      keyed(
        held,
        all.views,
        (one) => one.key,
        () => {
          const part = queuePart(ctx)
          const link = el('a')
          part.head.title.replaceChildren(link)
          part.node.tade = part
          return part.node
        },
        (part, view) => {
          const { host } = view
          const link = part.tade.head.title.firstChild
          textIn(link, host.project)
          link.setAttribute('href', projectPath(ctx.place(), host.project))
          const n = view.items.length
          const where = host.machine === '' ? '' : `on ${machineNamed(host.machine)}`
          const limit = host.desk?.limit ?? null
          const most = limit === null ? '' : `${limit} at most`
          const said = [n === 0 ? '' : `${n} queued`, agentsSaid(view.agents), most, where]
          part.tade.update(view, said.filter((one) => one !== '').join(', '))
        },
      )
      none.hidden = all.views.length > 0
      textIn(none, noneSaid(store, place, 'Nothing is queued.'))
      away.hidden = all.away === 0
      textIn(
        away,
        all.away === 1
          ? 'One project is on a machine that is not answering, so its queue is not shown.'
          : `${all.away} projects are on machines that are not answering, so their queues are not shown.`,
      )
      add.update()
    },
  }
}

function noneSaid(store, place, words) {
  if (!store.had) return 'Asking the machine…'
  return filtered(place) ? `${words.replace(/\.$/, '')} inside this filter.` : words
}

// ── every project ───────────────────────────────────────────────────────────

function projectsScreen(ctx) {
  const shell = shellOf('projects-screen', 'Projects')
  const bar = filterBar(ctx)
  into(shell.acts, bar.node)
  const list = el('ul', { class: 'prows' })
  const none = el('p', { class: 'empty' })
  into(shell.col, list, none)
  return {
    node: shell.node,
    title: shell.title,
    update({ store, rows, place, now }) {
      const all = projectsView(store, rows, place, now)
      bar.update(place)
      const need = all.reduce((sum, one) => sum + one.need, 0)
      textIn(
        shell.sub,
        parts([
          all.length === 1 ? '1 project' : `${all.length} projects`,
          need === 0 ? '' : needSaid(need),
        ]),
      )
      keyed(
        list,
        all,
        (one) => one.key,
        () => {
          const item = el('li')
          const link = el('a', { class: 'prow' })
          const first = el('span', { class: 'q1' })
          into(
            first,
            el('b'),
            el('span', { class: 'pj' }),
            el('span', { class: 'nx', text: 'paused' }),
          )
          into(
            link,
            first,
            el('span', { class: 'pneed' }),
            el('span', { class: 'q2' }),
            el('span', { class: 'q2 is-bad' }),
          )
          item.append(link)
          return item
        },
        (item, one) => {
          const [first, needs, said, red] = item.firstChild.children
          textIn(first.children[0], one.name)
          textIn(first.children[1], `on ${one.where}`)
          first.children[2].hidden = !one.paused
          textIn(needs, one.need === 0 ? '' : needSaid(one.need))
          textIn(said, one.said)
          textIn(red, one.red)
          red.hidden = one.red === ''
          item.firstChild.setAttribute('href', projectPath(place, one.name))
        },
      )
      none.hidden = all.length > 0
      textIn(none, noneSaid(store, place, 'No project is open.'))
    },
  }
}

const needSaid = (n) => (n === 1 ? '1 needs you' : `${n} need you`)

// ── one project ─────────────────────────────────────────────────────────────

function projectScreen(ctx) {
  const shell = shellOf('project-screen', '', backPress(ctx))
  const only = button('Only this project', { does: () => onlyThis() })
  const talk = el('a', {
    class: 'btn',
    text: 'Talk about it',
    attrs: { href: pathOf({ ...HOME, view: 'tade' }) },
  })
  const start = el('a', { class: 'btn', text: 'New agent' })
  into(shell.acts, start, only, talk)
  const work = listOf(ctx)
  const quiet = el('p', { class: 'quiet' })
  const hosts = el('div', { class: 'parts' })
  const over = listOf(ctx)
  for (const one of [work, over]) one.node.classList.add('in-work')
  /** Where the work is drawn when it is not one machine's. */
  const own = el('div', { class: 'slot' })
  into(shell.col, own, hosts, over.node)
  let name = null
  let view = null
  const add = addPart(ctx, () => addable(), false)
  into(shell.node, add.node)

  function onlyThis() {
    const on = ctx.place().projects
    ctx.filter({ projects: on.length === 1 && on[0] === name ? [] : [name] })
  }
  function addable() {
    const list = (view?.hosts ?? []).map((one) => one.host)
    const can = list.filter((host) => standingOn(host, 'add', ctx.session()).kind === 'yes')
    return can.length > 0 ? can : list
  }

  return {
    node: shell.node,
    title: shell.title,
    type: () => add.type(),
    update({ store, rows, place, now }) {
      view = projectView(store, rows, place.project, place, now)
      if (name !== place.project) {
        name = place.project
        shell.scroll.scrollTop = 0
        add.reset()
      }
      textIn(shell.title, name)
      start.setAttribute('href', pathOf({ ...HOME, view: 'start', at: name ?? '' }))
      const filteredTo = place.projects.length === 1 && place.projects[0] === name
      textIn(
        only.querySelector('.btn-words'),
        filteredTo ? 'Show every project' : 'Only this project',
      )
      only.setAttribute('aria-pressed', filteredTo ? 'true' : 'false')
      textIn(shell.sub, subSaid(store, view))
      keyed(
        hosts,
        view.hosts,
        (one) => one.key,
        () => {
          const part = hostPart(ctx)
          part.node.tade = part
          return part.node
        },
        (part, one) => part.tade.update(one, view.hosts.length > 1),
      )
      // What needs you and who works come after the facts; with two machines they
      // are both machines', so they come before either.
      const at = view.hosts.length === 1 ? hosts.firstChild.tade.slot : own
      if (work.node.parentNode !== at) into(at, work.node, quiet)
      work.update({ sections: view.sections, place, open: null, now, none: '' })
      quiet.hidden = !view.here || !view.quiet
      textIn(quiet, 'Nothing here needs you and nobody is working.')
      over.update({ sections: view.over, place, open: null, now, none: '' })
      add.update()
    },
  }
}

function subSaid(store, view) {
  if (!store.had) return 'Asking the machine…'
  if (view.here) return ''
  return 'No machine here has it open now.'
}

/** One machine's half of a project: its facts, its queue, its clocks, its checks, what finished. */
function hostPart(ctx) {
  const node = el('div', { class: 'host' })
  const name = el('h3', { class: 'host-name' })
  const facts = el('dl', { class: 'wfacts' })
  const slot = el('div', { class: 'slot' })
  const queue = queuePart(ctx)
  const clocks = secOf('Schedules and watches')
  const checks = projectChecks(ctx)
  const links = treeLinks()
  // This machine's alone: another one's shells are typed into at that machine.
  const terminals = el('a', { class: 'btn', text: 'Terminals' })
  links.node.append(terminals)
  const finished = secOf('Finished today')
  const clockCame = el('p', { class: 'came', attrs: { role: 'status' } })
  clockCame.hidden = true
  into(clocks.node, clockCame)
  into(node, name, facts, links.node, slot, queue.node, clocks.node, checks.node, finished.node)
  let host = null

  async function turn(clock, change) {
    clockCame.hidden = false
    textIn(clockCame, 'Sending…')
    const done = await pressOn(ctx, host, 'clock', { clock, change })
    textIn(clockCame, `${clock.name?.words ?? clock.id} ${done.said}`)
    classOn(clockCame, 'is-bad', !done.ok)
  }

  return {
    node,
    slot,
    update(one, several) {
      host = one.host
      name.hidden = !several
      textIn(name, `On ${machineNamed(host.machine)}`)
      keyed(
        facts,
        one.facts,
        (fact) => fact.key,
        () => {
          const item = el('div')
          const said = el('dd')
          into(said, el('b'), el('span'))
          return into(item, el('dt'), said)
        },
        (item, fact) => {
          textIn(item.firstChild, fact.key)
          textIn(item.lastChild.firstChild, fact.said)
          textIn(item.lastChild.lastChild, fact.under)
          classOn(item, 'is-bad', fact.bad)
        },
      )
      queue.update(one.queue)
      const unknown = host.desk === null

      textIn(clocks.count, one.clocks.length === 0 ? '' : String(one.clocks.length))
      clocks.say(unknown ? 'Not known.' : one.clocks.length === 0 ? 'None.' : '')
      const can = standingOn(host, 'clock', ctx.session())
      keyed(
        clocks.list,
        one.clocks,
        (row) => row.key,
        () => {
          const item = el('li', { class: 'ck' })
          const words = el('div')
          into(words, el('b'), el('span', { class: 'ck-when' }), el('span', { class: 'q2' }))
          const press = button('Pause', {
            does: () => void turn(item.tadeClock, item.tadeClock.paused ? 'resume' : 'pause'),
          })
          return into(item, words, press)
        },
        (item, row) => {
          const [words, press] = item.children
          item.tadeClock = row.clock
          textIn(words.children[0], row.name)
          textIn(words.children[1], row.when)
          classOn(words.children[1], 'is-bad', row.bad)
          textIn(words.children[2], row.said)
          classOn(item, 'is-off', row.paused)
          press.hidden = can.kind !== 'yes'
          textIn(press.querySelector('.btn-words'), row.paused ? 'Turn back on' : 'Pause')
          press.setAttribute('aria-label', `${row.paused ? 'Turn back on' : 'Pause'} ${row.name}`)
        },
      )

      links.update(ctx.place(), { project: host.project, of: '', on: host.machine })
      terminals.hidden = host.machine !== ''
      terminals.setAttribute('href', pathOf(shellPlace(host.project)))
      checks.update(host, ctx.place(), ctx.now())

      textIn(finished.count, one.finished.length === 0 ? '' : String(one.finished.length))
      finished.say(unknown ? 'Not known.' : one.finished.length === 0 ? 'Nothing yet.' : '')
      keyed(
        finished.list,
        one.finished,
        (row) => row.key,
        () => {
          const item = el('li', { class: 'ck' })
          const words = el('div')
          into(words, el('b'), el('span', { class: 'q2' }))
          return into(item, markOf('done'), words)
        },
        (item, row) => {
          const words = item.lastChild
          finishedIn(words.firstChild, row, ctx.place())
          textIn(words.lastChild, row.said)
        },
      )
    },
  }
}

/** A finished task's name: a link while it is still here to be read. */
function finishedIn(node, row, place) {
  if (row.row === null) {
    if (node.firstElementChild !== null) node.replaceChildren()
    textIn(node, row.name)
    return
  }
  if (node.firstElementChild === null) node.replaceChildren(el('a'))
  textIn(node.firstElementChild, row.name)
  node.firstElementChild.setAttribute(
    'href',
    pathOf({ ...place, task: row.row.id, machine: row.row.machine }),
  )
}

function secOf(word) {
  const node = el('section', { class: 'sec' })
  const head = headOf(word)
  const none = el('p', { class: 'quiet lead' })
  const list = el('ul', { class: 'cks' })
  into(node, head.node, none, list)
  return {
    node,
    list,
    count: head.count,
    say(words) {
      none.hidden = words === ''
      textIn(none, words)
      list.hidden = words !== ''
    },
  }
}
