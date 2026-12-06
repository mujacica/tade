// The screens that take the pane whole. Each is built once and patched from one
// view (`work.js`). The Queue, the Projects and the Documents come with the page;
// the rest are read when they are first opened (`later.js`), so a phone that
// never opens one never pays for it. Every file a screen adds is asked for at
// once, so that costs one answer and not one for each file under another.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { docsScreen } from './docs-screen.js'
import { laterScreen } from './later.js'
import { button, topHeading } from './make.js'
import { filtered, filterSaid, HOME, machineNamed, pathOf, TREE_VIEWS } from './place.js'
import { PLAIN_VIEWS, PLAIN_WORDS } from './plain.js'
import { addPart, queuePart } from './queue-part.js'
import { agentsSaid, countsSaid, hostsOf, parts, projectsView, queuesOf } from './work.js'
import { pressOn, standingOn } from './work-acts.js'

/** The screens drawn here, by their word in the address. */
export const PANE_VIEWS = [
  'queue',
  'projects',
  'project',
  'docs',
  'terminals',
  'machine',
  ...TREE_VIEWS,
  ...PLAIN_VIEWS,
]

/** The screen that draws each: a tree's five are one, and so are the plain ones. */
const DRAWN = ['queue', 'projects', 'project', 'docs', 'terminals', 'machine', 'tree', 'plain']
/** Read when they are opened. */
const LATER = ['project', 'terminals', 'machine', 'tree', 'plain']
const drawnBy = (view) =>
  TREE_VIEWS.includes(view) ? 'tree' : PLAIN_VIEWS.includes(view) ? 'plain' : view

/** Each screen's own files, asked for together: the first has the screen. */
const treeFiles = () => [
  import('./tree-screen.js'),
  import('./trees.js'),
  import('./tree-checks.js'),
  import('./tree-files.js'),
  import('./tree-findings.js'),
  import('./tree-reviews.js'),
]
const readProject = async () =>
  (await Promise.all([import('./project-screen.js'), ...treeFiles()]))[0].projectScreen
const readMachine = async () => (await import('./machine-screen.js')).machineScreen
const readTree = async () => (await Promise.all(treeFiles()))[0].treeScreen
const readPlain = async () =>
  (
    await Promise.all([
      import('./plain-screen.js'),
      import('./plain-own.js'),
      import('./proof.js'),
      import('./settings-home.js'),
      import('./settings-groups.js'),
    ])
  )[0].plainScreen
const readShells = async () =>
  (
    await Promise.all([
      import('./shell-screen.js'),
      import('./shells.js'),
      import('./shell-grid.js'),
      import('../full-grid.js'),
      import('../full-cells.js'),
      import('../full-widths.js'),
      import('../full-keys.js'),
    ])
  )[0].shellScreen

export function screensOf(ctx) {
  const node = el('main', { class: 'pane screen-pane', attrs: { tabindex: '-1' } })
  const later = (klass, words, read, named) =>
    laterScreen(ctx, shellOf(klass, words, backPress(ctx)), read, named)
  const screens = {
    queue: queueScreen(ctx),
    projects: projectsScreen(ctx),
    project: later('project-screen', '', readProject, (place) => place.project),
    docs: docsScreen(ctx, shellOf('docs-screen', 'Documents'), filterBar(ctx)),
    terminals: later('terminals-screen', 'Terminals', readShells, () => 'Terminals'),
    machine: later('machine-screen', '', readMachine, (place) => machineNamed(place.on)),
    tree: later('tree-screen', '', readTree, (place) => place.project),
    plain: later('plain-screen', '', readPlain, (place) => PLAIN_WORDS[place.view].name),
  }
  into(node, ...DRAWN.map((key) => screens[key].node))
  let now = 'queue'
  return {
    node,
    /** `{ store, rows, place, now, alone }`, drawn only where one of these is the screen. */
    update(view) {
      now = drawnBy(view.place.view)
      for (const key of LATER) if (key !== now) screens[key].close()
      for (const key of DRAWN) screens[key].node.hidden = key !== now
      screens[now].update(view)
      // The list is put away wherever a screen is open (`frame.css`), so its name is the page's.
      topHeading(screens[now].title, true)
    },
    type: () => screens[now].type?.(),
    /** The one press a screen is for: a merge, a run of the checks. */
    press: () => screens[now].press?.(),
    /** Nothing here is on the screen: nothing is read on. */
    rest() {
      for (const key of LATER) screens[key].close()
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
      // Only where a press goes: here, or another machine's through Tade (`hand.js`).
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
  // Where a new agent is started, now that Settings holds only settings.
  const start = el('a', {
    class: 'btn',
    text: 'New agent',
    attrs: { href: pathOf({ ...HOME, view: 'start' }) },
  })
  into(shell.acts, start, bar.node)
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
