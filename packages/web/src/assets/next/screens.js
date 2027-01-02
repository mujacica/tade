// The screens that take the pane whole. Each is built once and patched from one
// view (`work.js`). The Projects come with the page; the rest, the Documents
// among them, are read when they are first opened (`later.js`), so a phone that
// never opens one never pays for it. Every file a screen adds is asked for at
// once, so that costs one answer and not one for each file under another.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { laterScreen } from './later.js'
import { button, topHeading } from './make.js'
import { sheetRead } from './pane-later.js'
import { filtered, filterSaid, HOME, pathOf, TREE_VIEWS } from './place.js'
import { PLAIN_VIEWS, PLAIN_WORDS } from './plain.js'
import { closedWaiting, closedWaitingSaid, projectsView } from './work.js'
import { pressOn } from './work-acts.js'

/** Read when they are opened. */
const LATER = [
  'docs',
  'todos',
  'project',
  'plan',
  'terminals',
  'machine',
  'timeline',
  'server',
  'threads',
  'tree',
  'plain',
]
const DRAWN = ['projects', ...LATER]

/** By their word in the address. */
export const PANE_VIEWS = [...DRAWN.slice(0, -2), ...TREE_VIEWS, ...PLAIN_VIEWS]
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
  import('./tree-words.js'),
  import('./code-colour.js'),
]
const readProject = async () =>
  (
    await Promise.all([
      import('./project-screen.js'),
      import('./queue-part.js'),
      import('./plan-picture.js'),
      import('../plan-layout.js'),
      import('./clash.js'),
      sheetRead('plan-sheet', 'plan.css'),
      ...treeFiles(),
    ])
  )[0].projectScreen
const readPlan = async () =>
  (
    await Promise.all([
      import('./plan-screen.js'),
      import('./plan-picture.js'),
      import('../plan-layout.js'),
      import('./clash.js'),
      sheetRead('plan-sheet', 'plan.css'),
    ])
  )[0].planScreen
const readMachine = async () => (await import('./machine-screen.js')).machineScreen
const readTimeline = async () => (await import('./timeline-screen.js')).timelineScreen
const readThreads = async () =>
  (
    await Promise.all([
      import('./threads-screen.js'),
      import('./threads.js'),
      import('./threads-parts.js'),
      import('./channel-stream.js'),
      import('./box-clip.js'),
      import('./times.js'),
    ])
  )[0].threadsScreen
const readDocs = async () => {
  const [{ docsScreen }] = await Promise.all([
    import('./docs-screen.js'),
    import('./docs-list.js'),
    import('./doc-tile.js'),
    import('./doc-page.js'),
    import('./csv.js'),
  ])
  return (ctx, shell) => docsScreen(ctx, shell)
}
const readTodos = async () =>
  (
    await Promise.all([
      import('./todos.js'),
      import('./todo-form.js'),
      import('./todo-page.js'),
      import('./todo-sift.js'),
      import('./todo-words.js'),
    ])
  )[0].todosScreen
const readTree = async () => (await Promise.all(treeFiles()))[0].treeScreen
const readPlain = async () =>
  (
    await Promise.all([
      import('./plain-screen.js'),
      import('./plain-own.js'),
      import('./settings-home.js'),
      import('./settings-groups.js'),
      import('./settings-edit.js'),
      import('./project-cards.js'),
      import('./hand-line.js'),
      import('./groups-page.js'),
      import('./account-marks.js'),
      import('./plain-parts.js'),
      import('./plain-picker.js'),
      import('./setup-board.js'),
      import('./usage-board.js'),
      import('../setup-row.js'),
      sheetRead('plain-sheet', 'plain.css'),
    ])
  )[0].plainScreen
export const readShells = async () =>
  (
    await Promise.all([
      import('./shell-screen.js'),
      import('./shells.js'),
      import('./shell-grid.js'),
      // A full terminal's follow; its VT (`full-vt.js`) is read on the first one opened.
      import('./shell-full.js'),
      import('../full-grid.js'),
      import('../full-cells.js'),
      import('../full-widths.js'),
      import('../full-keys.js'),
      // Its list of terminals is drawn as a plain screen's rows are.
      sheetRead('plain-sheet', 'plain.css'),
      sheetRead('shell-sheet', 'shell.css'),
    ])
  )[0].shellScreen

export function screensOf(ctx) {
  const node = el('main', { class: 'pane screen-pane', attrs: { tabindex: '-1' } })
  const later = (klass, words, read, named, top = true) =>
    laterScreen(ctx, shellOf(klass, words, backPress(ctx), top), read, named)
  const screens = {
    projects: projectsScreen(ctx),
    // A project's own screens keep the project tabs over them: their heads are not the top bar.
    project: later('project-screen', '', readProject, (place) => place.project, false),
    plan: laterScreen(
      ctx,
      shellOf('plan-screen', ''),
      readPlan,
      (place) => `${place.project} › plan`,
    ),
    docs: laterScreen(ctx, shellOf('docs-screen', 'Documents'), readDocs, () => 'Documents'),
    todos: later('todos-screen', 'To-do', readTodos, () => 'To-do'),
    terminals: later('terminals-screen', 'Terminals', readShells, () => 'Terminals'),
    machine: later('machine-screen', '', readMachine, () => 'This machine'),
    timeline: later('timeline-screen', 'Timeline', readTimeline, () => 'Timeline'),
    threads: later('threads-screen', 'Threads', readThreads, () => 'Threads'),
    server: later(
      'server-screen',
      '',
      async () => (await import('./server-screen.js')).serverScreen,
      () => '',
    ),
    tree: later('tree-screen', '', readTree, (place) => place.project, false),
    plain: later('plain-screen', '', readPlain, (place) => PLAIN_WORDS[place.view].name),
  }
  into(node, ...DRAWN.map((key) => screens[key].node))
  let now = 'projects'
  return {
    node,
    /** `{ store, rows, place, now, alone }`, drawn only where one of these is the screen. */
    update(view) {
      now = drawnBy(view.place.view)
      for (const key of LATER) if (key !== now) screens[key].close()
      for (const key of DRAWN) screens[key].node.hidden = key !== now
      screens[now].update(view)
      // The list is put away wherever a screen is open (`frame.css`), so its name is the page's.
      topHeading(screens[now].title, screens[now].titled?.() !== false)
    },
    type: () => screens[now].type?.(),
    /** ⌘.: the screen's own sidebar put away or back, where it has one (Threads). */
    fold: () => screens[now].fold?.(),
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
          'a.row, a.dt, .pl-p, a.prow, .file-fold, .ck b a, .entry a, .plain-row a, .plain-row button',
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

/**
 * A screen: a head with its name and counts, a column that scrolls, and a dock.
 * A head with a way back is `is-top` (`pane.css`): on a phone and a Duo it is
 * the top bar, ‹ before the name, and never a row of its own under it; on a desk
 * it is not drawn where it would only repeat the top bar's name.
 */
function shellOf(klass, words, back, top = back !== undefined) {
  const node = el('div', { class: `screen ${klass}` })
  const head = el('header', { class: top ? 'mh is-top' : 'mh' })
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
    label: 'Show all projects',
    does: () => ctx.filter({ projects: [] }),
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
  pathOf({ ...place, view: 'project', project: name, task: null })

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
  // Queued work in a closed project is in no queue: one line each, and the way to open one.
  const closed = el('div', { class: 'closed-waiting' })
  const lines = el('ul')
  const opening = el('a', {
    class: 'btn',
    text: 'Open a project',
    attrs: { href: pathOf({ ...HOME, view: 'folders' }) },
  })
  into(closed, lines, opening)
  into(shell.col, list, none, closed)
  return {
    node: shell.node,
    title: shell.title,
    update({ store, rows, inboxRows = rows, place, now }) {
      const all = projectsView(store, rows, place, now, inboxRows)
      bar.update(place)
      const need = all.reduce((sum, one) => sum + one.need, 0)
      // The place is already named Projects: its head does not repeat that word.
      textIn(shell.sub, need === 0 ? '' : needSaid(need))
      keyed(
        list,
        all,
        (one) => one.key,
        () => {
          const item = el('li')
          const link = el('a', { class: 'prow' })
          const first = el('span', { class: 'q1' })
          into(first, el('b'), el('span', { class: 'nx', text: 'paused' }))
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
          first.children[1].hidden = !one.paused
          textIn(needs, one.need === 0 ? '' : needSaid(one.need))
          textIn(said, one.said)
          textIn(red, one.red)
          red.hidden = one.red === ''
          item.firstChild.setAttribute('href', projectPath(place, one.name))
        },
      )
      none.hidden = all.length > 0
      textIn(none, noneSaid(store, place, 'No project is open.'))
      classOn(none, 'ld', !store.had)
      const waiting = closedWaiting(store, place)
      closed.hidden = waiting.length === 0
      keyed(
        lines,
        waiting,
        (one) => one.key,
        () => el('li', { class: 'quiet' }),
        (line, one) => textIn(line, closedWaitingSaid(one)),
      )
    },
  }
}

const needSaid = (n) => (n === 1 ? '1 needs you' : `${n} need you`)
