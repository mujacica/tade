// The agents sidebar: one project's, one list in three groups (Amir, 2 Jan) — its agents with the
// smart queue under them; To look at, its to-dos, documents and changes; and Project, its reviews,
// automations, notes, files, git and what extensions list. A closed section says what is in it.
// The project tabs over it are here too. `agentsView`
// and `tabsView` are pure (`test/desk-agents.test.ts`); the two nodes are below them.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { agentCost, agentTokens, workedElapsed } from '../figures.js'
import { icon } from '../icons.js'
import { standing } from './acts.js'
import {
  finishedAgent,
  hidesFinished,
  keepFinishedFilter,
  leaving,
  showsAgent,
} from './agent-lifecycle.js'
import { menuTrigger, rowActions } from './agent-row-actions.js'
import { rowMark, sorted } from './folds.js'
import { button, markIn, markOf, saysIn } from './make.js'
import { sheetRead } from './pane-later.js'
import { HOME, pathOf, planPlace } from './place.js'
import {
  QUEUE_SCOPES,
  queueLook,
  queueSays,
  queueTreeOf,
  shownBy,
  stemsOf,
  toldOf,
  waitsIn,
} from './queue-tree.js'
import { foldsKept, keepFold } from './side-folds.js'
import { oldestTodo, todoCount } from './todo-read.js'
import { clocksOf, hostsOf, momentSaid } from './work.js'
import { standingOn } from './work-acts.js'

/** A wire moment as a number; null where none was said or it cannot be read. */
function moment(at) {
  if (at === null || at === undefined) return null
  const parsed = typeof at === 'number' ? at : Date.parse(at)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * The project a sidebar is of: the one the address names, else the one the
 * open agent is in, else where something needs you, else the first open.
 */
export function projectNow(place, rows, names) {
  if (place.project !== null && names.includes(place.project)) return place.project
  const open = place.task === null ? null : rows.find((row) => row.id === place.task)
  if (open && names.includes(open.project)) return open.project
  const needs = rows.find((row) => row.group === 'need' && names.includes(row.project))
  return needs?.project ?? names[0] ?? null
}

/** The marks a project tab counts, in the terminal's order (`view/standing.ts`). */
const TAB_MARKS = [
  ['need', '!'],
  ['fail', '✕'],
  ['work', '⠿'],
  ['queue', '◌'],
  ['idle', '●'],
  ['stopped', '○'],
  ['parked', '‖'],
]

/** One row as the terminal's project standing counts it, queue and all. */
function tabMark(row) {
  const said = row.task?.mark
  if (said === 'needs-you') return 'need'
  if (row.queued !== null && row.queued !== undefined) {
    return row.queued.state.kind === 'paused' ? 'parked' : 'queue'
  }
  if (row.group === 'queue') return 'queue'
  const marks = {
    failed: 'fail',
    working: 'work',
    idle: 'idle',
    stopped: 'stopped',
    parked: 'parked',
  }
  return marks[said] ?? marks[row.group] ?? (row.group === 'stall' ? 'work' : null)
}

/** What waits on you, what failed, what works, and every kind of work not started. */
export function countsOf(rows, project) {
  const counted = new Map()
  for (const row of rows) {
    if (row.project !== project || (row.kind !== 'task' && row.kind !== 'queue')) continue
    const mark = tabMark(row)
    if (mark !== null && mark !== undefined) counted.set(mark, (counted.get(mark) ?? 0) + 1)
  }
  return TAB_MARKS.map(([key, glyph]) => ({ key, glyph, n: counted.get(key) ?? 0 })).filter(
    (one) => one.n > 0,
  )
}

/**
 * The tabs along the top, one an open project, each with its counted marks and
 * the accent dot it is told apart by: its place in the list, on the machines'
 * wheel, so two projects on one page never wear the same. In Agents the chosen
 * one leads to its plan where it has one, and away from it again (`more`, `open`).
 */
export function tabsView(names, rows, chosen, place, projectAt = null) {
  return names.map((name, at) => {
    const on = name === chosen
    const open = on && place.view === 'plan'
    const more = open || (on && place.view === 'agents' && waitsIn(rows, name).length > 0)
    const next = on
      ? { ...HOME, view: 'agents', project: name, task: place.task, machine: place.machine }
      : (projectAt?.(name) ?? { ...HOME, view: 'agents', project: name, machine: place.machine })
    return {
      key: name,
      name,
      accent: at % 8,
      on,
      counts: countsOf(rows, name),
      more,
      open,
      href: more && !open ? pathOf(planPlace(name)) : pathOf(next),
    }
  })
}

/** Which side section a tree's screen in the pane is opened from. */
const TREE_SECTION = { changes: 'changes', files: 'files', commits: 'git' }

/** What an agent does, as its row and its box in a plan say it. */
export const agentSays = (row, group) =>
  group === 'done' && row.group === 'review'
    ? `Finished · ${row.what}`
    : row.task?.mark === 'parked'
      ? 'Parked'
      : group === 'off'
        ? row.task?.lane === 'none' && row.task?.starts === 0
          ? 'Not started'
          : 'Stopped'
        : row.what

/** The first line of something somebody wrote, for a heading that says what is in it. */
const lineOf = (said) => (said?.words ?? '').trim().split('\n', 1)[0]

/** A project's newest note as its closed section says it: its headline, else its own words. */
function noteSaid(note) {
  const line = lineOf(note?.summary) || lineOf(note?.text)
  return line === '' ? '' : `Newest: ${line}`
}

/** Documents that wait on a decision, as their closed section says them; null where none does. */
function toDecide(documents) {
  const [first] = documents?.waiting ?? []
  if (first === undefined) return null
  const n = documents.waiting.length + documents.more
  return `${n} to decide: ${first.title?.words || first.name}`
}

/** Where the checkout is, and what of it is not on the branch it goes to. */
function branchSaid(branch) {
  if (branch === null) return 'Branch not known'
  const ahead = branch.ahead ?? 0
  if (ahead === 0) return branch.name
  return `${branch.name}, ${ahead} ${branch.base === `origin/${branch.name}` ? 'to push' : 'ahead'}`
}

/** The automation that runs next, as the closed section says it. */
function clockSaid(clocks, now) {
  const due = clocks
    .filter((one) => !one.paused && moment(one.clock.next) !== null)
    .sort((a, b) => moment(a.clock.next) - moment(b.clock.next))[0]
  return due === undefined ? '' : `Next: ${due.name}, ${momentSaid(due.clock.next, now)}`
}

/** One project's sidebar: its agents, its queue, its schedules and where its work is. */
export function agentsView(store, rows, project, place, now, hideFinished = false, scope = 'all') {
  // Which project is not known before the first snapshot: the side waits, never "No project".
  if (project === null) return store.had === true ? null : { waiting: true }
  const here = rows.filter(
    (row) => row.project === project && row.kind === 'task' && !row.queued && row.group !== 'queue',
  )
  const done = here.filter(finishedAgent).sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || sorted(a, b))
  const asAgent = (row) => {
    const group = finishedAgent(row)
      ? 'done'
      : row.group === 'work' && row.task?.stalled === true
        ? 'stall'
        : row.group
    const facts = row.task?.vitals?.row ?? null
    const worked = row.task?.vitals?.worked ?? null
    const elapsed = workedElapsed(
      worked === null ? null : { ...worked, since: moment(worked.since) },
      now,
    )
    // The window's size mark beside what it does (`sizeChange`), where it says one.
    const size = row.task?.sizeChange ?? ''
    return {
      key: row.key,
      row,
      group,
      name: row.name,
      size,
      tokens: agentTokens(facts?.spend),
      runtime: agentCost(facts?.spend, elapsed, worked?.unknown === true),
      what: agentSays(row, group),
      on: row.id === place.task,
      href: pathOf({ ...HOME, view: 'agents', project, task: row.id }),
    }
  }
  const finished = done.map(asAgent)
  const host = hostsOf(store, { ...HOME, projects: [project] })[0] ?? null
  // The SMART QUEUE as the resolved tree has it (`queue-tree.js`), and the part the filter shows.
  const waiting = rows.filter((row) => row.queued !== null && row.project === project)
  const tree = queueTreeOf(waiting)
  const shown = tree.filter(
    (one) => !leaving.has(one.row.key) && (one.row.id === place.task || shownBy(scope, one)),
  )
  const stems = stemsOf(shown)
  const clock = (at) => momentSaid(at, now)
  const branch = host?.desk?.branch ?? null
  // The project's own checkout, whose CHANGES, FILES and GIT the side lists.
  const at = { project, of: '' }
  const notes = [...(store.rows?.notes?.values() ?? [])].filter(
    (one) => one.scope === null || one.scope === project,
  )
  const note = notes.reduce(
    (newest, one) =>
      newest === null || (moment(one.at) ?? 0) > (moment(newest.at) ?? 0) ? one : newest,
    null,
  )
  const clocks = host === null ? [] : clocksOf(host, now).filter((one) => !leaving.has(one.key))
  const next = tree.find((one) => shownBy('next', one))
  const deciding = toDecide(host?.desk?.documents)
  return {
    project,
    // No snapshot yet: the side waits with Tade's mark rather than saying nobody is here.
    reading: store.had !== true,
    agents: [
      ...here
        .filter((row) => !finishedAgent(row))
        .sort(sorted)
        .map(asAgent),
      ...finished.filter(({ row }) => showsAgent(row, place.task, hideFinished)),
    ],
    done: finished,
    all: here.length,
    hideFinished,
    scope,
    queued: tree.length,
    // What its folded heading says: the next to start, or the first that waits where none is.
    queueSaid:
      next !== undefined
        ? `Next: ${next.row.name}`
        : tree.length > 0
          ? `Waiting: ${tree[0].row.name}`
          : '',
    queue: shown.map((one, i) => {
      const look = queueLook(one.row, one.parent === null, clock)
      return {
        key: one.row.key,
        row: one.row,
        name: one.row.name,
        ...look,
        stem: stems[i].stem,
        bars: stems[i].bars,
        says: queueSays(one.row, project),
        told: toldOf(one.row),
        on: one.row.id === place.task,
        href: pathOf({ ...HOME, view: 'agents', project, task: one.row.id }),
      }
    }),
    paused: host?.desk?.queue?.paused != null,
    // The TUI's rule (`renderQueue`): offered where anything here waits, started or not.
    plan:
      place.view === 'plan'
        ? pathOf({ ...HOME, view: 'agents', project })
        : waitsIn(rows, project).length > 0
          ? pathOf(planPlace(project))
          : '',
    planned: place.view === 'plan',
    host,
    clocks,
    clocksSaid: clockSaid(clocks, now),
    // Each opens in place, and what is chosen in it opens in the pane beside (`side-sections.js`).
    // `said` is what it says closed, where the rows already carry it (`side-said.js` has the rest).
    links: [
      { key: 'todos', word: 'To-do', n: null, said: '' },
      { key: 'docs', word: 'Documents', n: null, said: deciding ?? '', need: deciding !== null },
      {
        key: 'changes',
        word: 'Changes',
        n: branch?.dirty ?? null,
        said: branch?.base ? `vs ${branch.base.replace(/^origin\//, '')}` : '',
      },
      {
        key: 'notes',
        word: 'Notes',
        n: notes.length,
        said: noteSaid(note),
      },
      { key: 'files', word: 'Files', n: null, said: '' },
      {
        key: 'git',
        word: 'Git',
        n: null,
        said: host?.desk ? branchSaid(branch) : '',
        unread: host?.desk != null && branch === null,
      },
    ],
    // The section the address asks for, or the one whose work is open in the pane beside.
    section: place.section ?? TREE_SECTION[place.view] ?? null,
    tree: at,
    branch,
    place,
    started: pathOf({ ...HOME, view: 'start', at: project }),
  }
}

// ── The nodes ─────────────────────────────────────────────────────────────────

/** The window's ⇄ (`clash.js`), read with the first row whose work would collide. */
const clashIn = (item, top, task) =>
  (task?.conflicts || item.tadeClash) &&
  import('./clash.js').then((one) => one.clashIn(item, top, task))

/** Links on the page open in it, not as a load: the page's own click handler takes them. */
function counted(node, counts) {
  keyed(
    node,
    counts,
    (one) => one.key,
    (one) => el('span', { class: `tc tc-${one.key}` }),
    (span, one) => textIn(span, `${one.glyph}${one.n}`),
  )
}

/** The project tabs: a row along the top, scrolling sideways where there are many. With `pick`,
 * the very same tabs are buttons — the orchestrator switcher beside Tade uses these, not a copy. */
export function projectTabsOf(pick = null) {
  const node = el('nav', {
    class: 'ptabs',
    attrs: { 'aria-label': pick === null ? 'Projects' : 'Orchestrators' },
  })
  const list = el('div', { class: 'ptabs-row' })
  node.append(list)
  let shown
  return {
    node,
    update(tabs) {
      node.hidden = tabs.length === 0
      keyed(
        list,
        tabs,
        (one) => one.key,
        () => {
          const link = el(pick === null ? 'a' : 'button', {
            class: 'ptab',
            attrs: pick === null ? {} : { type: 'button' },
          })
          if (pick !== null) link.addEventListener('click', () => pick(link.dataset.key))
          into(
            link,
            el('span', { class: 'pdot', attrs: { 'aria-hidden': 'true' } }),
            el('span', { class: 'ptab-name' }),
            el('span', { class: 'ptab-n' }),
          )
          if (pick === null) link.append(el('span', { class: 'ptab-more' }))
          return link
        },
        (link, one) => {
          const [dot, name, n] = link.children
          link.dataset.key = one.key
          dot.className = `pdot accent-${one.accent}`
          textIn(name, one.name)
          counted(n, one.counts)
          classOn(link, 'on', one.on)
          if (one.on) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
          if (pick !== null) return
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
          // Another press of the chosen one opens its plan, and the next puts it away.
          const sign = link.lastChild
          sign.hidden = one.more !== true
          if (one.more) {
            if (sign.firstChild === null) sign.append(icon('chevron'))
            link.setAttribute('aria-expanded', String(one.open))
            link.title = one.open ? 'Close the plan' : 'Open the plan'
          } else {
            link.removeAttribute('aria-expanded')
            link.removeAttribute('title')
          }
        },
      )
      // The chosen one is whole in the row, once each time it is chosen: the
      // row's edge never cuts it, and a row scrolled by hand is left alone.
      const on = list.querySelector('.on')
      if (on === shown) return
      shown = on
      requestAnimationFrame(() => on?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
    },
  }
}

/**
 * A heading that folds what is under it: its mark, its word, what is in it while it is closed,
 * and its count. With a `key` its fold is kept on this device (`side-folds.js`).
 */
function sectionOf(word, open = true, key = null, glyph = null) {
  const node = el('section', { class: 'sb' })
  const head = el('button', { class: 'sb-h', attrs: { type: 'button' } })
  const right = el('span', { class: 'sb-r' })
  const count = el('span', { class: 'sb-n' })
  if (glyph !== null) head.append(into(el('span', { class: 'sb-g' }), icon(glyph)))
  into(head, el('span', { class: 'sb-w', text: word }), right, count, icon('chevron'))
  const body = el('div', { class: 'sb-body' })
  const kept = key === null ? undefined : foldsKept()[key]
  let shut = !(typeof kept === 'boolean' ? kept : open)
  let said = ''
  let stays = false
  // What is in it is read there once it is open, so only what still matters then stays said.
  const saidIn = () => textIn(right, shut || stays ? said : '')
  const fold = () => {
    head.setAttribute('aria-expanded', shut ? 'false' : 'true')
    classOn(node, 'is-shut', shut)
    body.hidden = shut
    saidIn()
  }
  head.addEventListener('click', () => {
    shut = !shut
    fold()
    if (key !== null) keepFold(key, !shut)
    node.tadeFolded?.(shut)
  })
  fold()
  into(node, head, body)
  return {
    node,
    body,
    head,
    /**
     * How many, and what it says closed. A count of none is not drawn (Amir): `none` says it in
     * words and lightens the heading. `need` is what waits on the person; `stays` is said open too;
     * `unread` is what nobody could look at, which is not the same as none, and `why` the reason.
     */
    count(n, words = '', is = {}) {
      textIn(count, n === null || n === undefined || n === 0 ? '' : String(n))
      said = words
      stays = is.stays === true
      saidIn()
      classOn(node, 'is-need', is.need === true)
      classOn(node, 'is-none', is.none === true)
      classOn(node, 'is-unread', is.unread === true)
      if (is.why) right.setAttribute('title', is.why)
      else right.removeAttribute('title')
    },
    /** Open it, where something asks for it (the address, or what is open beside). */
    open() {
      if (!shut) return false
      shut = false
      fold()
      return true
    },
    shut: () => shut,
  }
}

/** A group of sections: its heading, and the card they stand in. */
function groupOf(word) {
  const node = el('div', { class: 'side-group' })
  const card = el('div', { class: 'side-card' })
  into(node, el('h3', { class: 'side-gh', text: word }), card)
  return { node, card }
}

/** What draws a section's rows, read the first time one is opened (`side-sections.js`). */
let sections = null
const sectionsRead = () => (sections ??= import('./side-sections.js'))

/** The mark an automation wears, as the window's (`scheduleMark`): paused, failing, a watch, a clock. */
const clockMark = (one) =>
  one.paused ? '‖' : one.bad ? '!' : one.clock.kind === 'watch' ? '◎' : '↻'

/** The sidebar: one project's agents, queue, schedules and work. */
export function agentsSideOf(ctx, pane) {
  let hideFinished = hidesFinished()
  const node = el('aside', { class: 'side', attrs: { 'aria-label': 'Agents' } })
  // The page's one top heading wherever the sidebar is what is shown: off the
  // Inbox, whose list has the other, and never beside it. A desk's tabs say the
  // project, so there it is only heard (`side.css`); a drawer still shows it.
  const title = el('h2', { class: 'side-title', attrs: { 'aria-level': '1' } })
  // Agents are always open: everything else folds under them.
  const agents = el('section', { class: 'sb side-agents' })
  const agentCount = el('span', { class: 'sb-n' })
  const list = el('ol', { class: 'ag-list' })
  const none = el('p', { class: 'sb-none', text: 'Nobody is working here.' })
  const start = el('a', { class: 'side-add', attrs: { 'aria-label': 'Start an agent' } })
  start.textContent = '+'
  let finished = []
  const turnFinished = () => {
    hideFinished = !hideFinished
    keepFinishedFilter(hideFinished)
    ctx?.paint()
  }
  // The X alone, at every size (Amir, 2 Jan): how many it closes is asked as it is pressed.
  const closeDone = button('', {
    kind: 'bare side-head-act',
    icon: 'close',
    label: 'Close finished agents',
    does: () => pane?.cleanup(finished),
  })
  // Everything that makes something in the project, and what is done to the whole of it.
  const more = menuTrigger(
    button('', { kind: 'bare side-head-act side-more', icon: 'more' }),
    (from, edge) => {
      if (last === null) return
      import('./side-menu.js')
        .then((m) => m.projectMenu(ctx, last, turnFinished, from, edge))
        .catch((err) =>
          ctx.announce(
            `The menu did not load: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
    },
  )
  into(
    agents,
    into(
      el('div', { class: 'side-section-head' }),
      into(
        el('h3', { class: 'sb-h' }),
        into(el('span', { class: 'sb-g' }), icon('queue')),
        el('span', { class: 'sb-w', text: 'Agents' }),
        agentCount,
      ),
      closeDone,
      start,
      more,
    ),
    into(el('div', { class: 'sb-body' }), list, none),
  )
  const queue = sectionOf('Smart queue', false, 'queue', 'play')
  const queued = el('ol', { class: 'q-list' })
  queue.body.append(queued)
  const clocks = sectionOf('Automations', false, 'automations', 'clock')
  const clockList = el('ol', { class: 'c-list' })
  clocks.body.append(clockList)
  // The filter over the queue, and its plan, as the window's pair of chips (`queueControls`):
  // one row at the top of the open section, so its heading keeps the whole width for its words.
  const scopes = el('div', { class: 'q-scopes', attrs: { role: 'group', 'aria-label': 'Show' } })
  const plan = el('a', { class: 'q-plan', text: 'plan' })
  const tools = into(el('div', { class: 'q-tools' }), scopes, plan)
  queue.node.dataset.section = 'queue'
  queue.body.prepend(tools)
  const queueNone = el('p', { class: 'sb-none' })
  queue.body.append(queueNone)
  const clocksNone = el('p', { class: 'sb-none', text: 'Nothing runs on a clock here.' })
  // The TUI's `Every…` and `Watch…` under AUTOMATIONS: the window's New automation, read on the press.
  const makes = ['agent', 'watch'].map((does) =>
    button(does === 'watch' ? 'Watch…' : 'Every…', {
      kind: 'chip',
      does: () => sectionsRead().then((m) => m.newClock(ctx, last?.project ?? '', does)),
    }),
  )
  clocks.body.append(clocksNone, into(el('p', { class: 'c-new' }), ...makes))
  // What is under each of these is read once it opens.
  const parts = new Map()
  const partOf = (key, word, glyph) => {
    const one = sectionOf(word, false, key, glyph)
    one.node.dataset.section = key
    one.drawn = null
    one.node.tadeFolded = (shut) => {
      if (!shut) sectionsShown(one, key)
    }
    parts.set(key, one)
    return one.node
  }
  clocks.node.dataset.section = 'automations'
  // The extensions' own sections (`side-lists.js`): read once a project is shown.
  const reviews = el('div', { class: 'side-lists-at' })
  const lists = el('div', { class: 'side-lists-at' })
  let listed = null
  const working = into(el('div', { class: 'side-card' }), agents, queue.node)
  const look = groupOf('To look at')
  into(
    look.card,
    partOf('todos', 'To-do', 'todo'),
    partOf('docs', 'Documents', 'file'),
    partOf('changes', 'Changes', 'diff'),
  )
  const own = groupOf('Project')
  own.card.classList.add('side-own')
  into(
    own.card,
    reviews,
    clocks.node,
    partOf('notes', 'Notes', 'edit'),
    partOf('files', 'Files', 'folder'),
    partOf('git', 'Git', 'branch'),
    lists,
  )
  const empty = el('p', { class: 'sb-none side-empty', text: 'No project is open here.' })
  into(node, title, working, look.node, own.node, empty)
  let last = null
  /** Read what draws a work section, then draw it under its heading. */
  function sectionsShown(one, key) {
    if (one.drawn === null || one.drawn === 'failed') {
      one.drawn = 'reading'
      sectionsRead()
        .then((m) => {
          one.drawn = m.sectionOf(ctx, key)
          one.body.replaceChildren(one.drawn.node)
          if (last !== null) one.drawn.update(last)
        })
        .catch((err) => {
          // Read again at the next press, never at every paint.
          one.drawn = 'failed'
          const why = err instanceof Error ? err.message : String(err)
          one.body.replaceChildren(el('p', { class: 'sb-none', text: `It did not load: ${why}` }))
        })
    } else if (one.drawn !== 'reading' && last !== null) one.drawn.update(last)
  }
  /** The extensions' sections for the project shown, read the first time and kept up after. */
  function listsShown(project) {
    if (!project || typeof ctx?.ask !== 'function') return
    if (listed === null) {
      listed = 'reading'
      void sheetRead('side-lists-sheet', 'side-lists.css')
      import('./side-lists.js')
        .then((m) => {
          listed = m.sideLists(ctx, sectionOf)
          reviews.replaceChildren(listed.reviews)
          lists.replaceChildren(listed.node)
          if (last !== null) listed.update(last.project)
        })
        .catch((err) => {
          listed = null
          const why = err instanceof Error ? err.message : String(err)
          lists.replaceChildren(el('p', { class: 'sb-none', text: `It did not load: ${why}` }))
        })
    } else if (listed !== 'reading') listed.update(project)
  }

  /** Whether the side is on the page now: one behind the Inbox or an agent reads nothing. */
  const seen = () => node.checkVisibility?.() !== false

  /** What the closed sections say that the rows do not carry (`side-said.js`), read the same way. */
  let told = null
  function saidShown(view) {
    if (typeof ctx?.ask !== 'function' || !seen()) return
    if (told === null) {
      told = 'reading'
      import('./side-said.js')
        .then((m) => {
          told = m.sideSaid(ctx, () => last !== null && linksShown(last))
          if (last !== null) told.update(last)
        })
        // Not read on this page then: a closed section says what its rows do, and opens as ever.
        .catch((err) => {
          told = 'failed'
          const why = err instanceof Error ? err.message : String(err)
          ctx.announce?.(`What the closed sections hold did not load: ${why}`)
        })
    } else if (typeof told !== 'string') told.update(view)
  }

  /** What one of them says: what waits on the person first, then what was read, then its own. */
  function linkSaid(one, view) {
    if (one.key === 'todos') {
      const n = ctx ? todoCount(ctx, view.project) : null
      const first = n ? oldestTodo(ctx, view.project) : ''
      return { n, said: first && n > 1 ? `Oldest: ${first}` : first, none: n === 0 }
    }
    const read = typeof told === 'string' ? null : (told?.of(one.key) ?? null)
    if (one.need) return { ...one, n: read?.n ?? null, none: false }
    if (one.key === 'notes') return { ...one, none: one.n === 0 }
    // The branch counts what is not committed, which is part of what its list has: where more of
    // that came since the list was read, the newer count stands until it is read again.
    if (read !== null && (one.n ?? 0) <= (read.n ?? 0)) return read
    if (read !== null && one.n === null) return read
    return { ...one, none: false }
  }

  function linksShown(view) {
    const nothing = new Map()
    for (const one of view.links) {
      const part = parts.get(one.key)
      const { n, said, none: isNone, unread, why } = linkSaid(one, view)
      nothing.set(one.key, isNone)
      part.count(n, said || (isNone ? 'None' : ''), {
        need: one.need === true,
        none: isNone,
        unread,
        why,
      })
      if (part.shut()) continue
      // Left open on this device: read as its project is first shown.
      if (part.drawn !== 'failed' && seen()) sectionsShown(part, one.key)
    }
    // A group with nothing in it is not drawn, unless the address asks for something there.
    const looked = ['todos', 'docs', 'changes']
    look.node.hidden =
      !looked.includes(view.section) && looked.every((key) => nothing.get(key) === true)
  }

  /** Where the address or the pane names a section, it is opened, and brought into view once. */
  let broughtTo = null
  let openedFor = null
  function sectionAsked(view) {
    const key = view.section
    if (key === null) {
      broughtTo = null
      openedFor = null
      return
    }
    const one = key === 'automations' ? clocks : parts.get(key)
    if (one === undefined) return
    // Once for each asking: folded after that, it stays folded.
    const asking = `${view.project} ${key}`
    if (openedFor !== asking) {
      openedFor = asking
      if (one.open() && key !== 'automations') sectionsShown(one, key)
    }
    if (broughtTo === key || view.place.section !== key) return
    broughtTo = key
    requestAnimationFrame(() => one.node.scrollIntoView({ block: 'start' }))
  }

  /**
   * One automation's presses, as the window's row and menu have them (`scheduleRow`,
   * `scheduleMenuItems`): ‖ or ▶ under the pointer, and ≡ for Open, Run now, Pause or Resume,
   * Rename… and Remove. Each only where the session may (`standingOn`).
   */
  function clockActs(item) {
    item.classList.add('side-row')
    const toggle = button('', {
      kind: 'bare side-row-quick',
      icon: 'pause',
      does: () => sectionsRead().then((m) => m.clockTurn(ctx, item.tadeClock)),
    })
    const more = menuTrigger(button('', { kind: 'bare side-row-more', icon: 'more' }), (from) =>
      sectionsRead().then((m) => m.clockMenu(ctx, item.tadeClock, from)),
    )
    const node = into(
      el('div', { class: 'side-row-acts' }),
      into(el('div', { class: 'side-quick' }), toggle),
      more,
    )
    item.tadeActs = {
      update(one, may) {
        const turn = one.paused ? 'Resume' : 'Pause'
        toggle.replaceChildren(icon(one.paused ? 'play' : 'pause'))
        toggle.hidden = !may.clock
        toggle.setAttribute('aria-label', `${turn} ${one.name}`)
        toggle.title = turn
        more.setAttribute('aria-label', `More about ${one.name}`)
      },
    }
    return node
  }

  function actionsFor(item, quick = false) {
    item.classList.add('side-row')
    item.tadeActions = rowActions(item, ctx, pane, quick)
    return item.tadeActions.node
  }

  /**
   * A queued piece's presses, as the window's tab has them under the pointer (`queueRow`):
   * pause it, or ▶ start it where it is paused; remove it; and ≡, its whole menu — move up and
   * down among the ready, hold, start now. Each only where the session may (`standing`).
   */
  function queueActs(item) {
    item.classList.add('side-row')
    const pause = button('', {
      kind: 'bare side-row-quick',
      icon: 'pause',
      does: () => quickOn(pause),
    })
    const play = button('', {
      kind: 'bare side-row-quick',
      icon: 'play',
      does: () => quickOn(play),
    })
    const remove = button('', {
      kind: 'bare side-row-quick',
      icon: 'close',
      does: () => quickOn(remove),
    })
    const more = menuTrigger(
      button('', { kind: 'bare side-row-more', icon: 'more' }),
      (from, edge) => pane?.rowMenu(item.tadeRow.row, item.tadeRow.href, from, edge),
    )
    const quickOn = (from) => pane?.rowQuick(item.tadeRow.row, from.tadeAction, from)
    const node = into(el('div', { class: 'side-row-acts' }), pause, play, remove, more)
    item.tadeActs = {
      update(one) {
        node.hidden = one.row.task === null
        const paused = one.row.queued.state.kind === 'paused'
        const session = ctx?.session()
        const may = (verb) => !!session && standing(one.row, verb, session).kind === 'yes'
        // ▶ is a start, the same press as Start now: it lifts a park and a pause (`queueRow`).
        pause.tadeAction = { verb: 'queue', word: 'Pause', with: { change: 'pause' } }
        play.tadeAction = { verb: 'queue', word: 'Start now', with: { change: 'start' } }
        pause.hidden = paused || !may('queue')
        play.hidden = !paused || !may('queue')
        pause.setAttribute('aria-label', `Pause ${one.name}`)
        play.setAttribute('aria-label', `Start ${one.name} now`)
        remove.tadeAction = { verb: 'remove', word: 'Remove' }
        remove.hidden = !may('remove')
        remove.setAttribute('aria-label', `Remove ${one.name} from the queue`)
        more.setAttribute('aria-label', `More about ${one.name}`)
      },
    }
    return node
  }

  function actionsIn(item, one) {
    item.tadeRow = one
    item.tadeActions.update(one)
  }

  function drawAgents(at, rows) {
    keyed(
      at,
      rows,
      (one) => one.key,
      () => {
        const item = el('li')
        const link = el('a', { class: 'ag' })
        const top = el('span', { class: 'ag-1' })
        into(top, el('b'), el('span', { class: 'ag-t' }))
        const what = el('span', { class: 'ag-s' })
        into(
          what,
          el('span', { class: 'ag-z' }),
          el('span', { class: 'ag-w' }),
          el('span', { class: 'ag-r' }),
        )
        into(link, markOf('off'), top, what)
        return into(item, link, actionsFor(item, true))
      },
      (item, one) => {
        const link = item.firstChild
        const [mark, top, what] = link.children
        markIn(mark, one.group === 'done' ? 'done' : rowMark(one.row))
        const name = top.querySelector('b')
        const tokens = top.querySelector('.ag-t')
        textIn(name, one.name)
        clashIn(item, top, one.row.task)
        textIn(tokens, one.tokens)
        const [size, words, runtime] = what.children
        textIn(size, one.size)
        saysIn(words, one.what, one.row.task?.gate)
        textIn(runtime, one.runtime)
        link.className = `ag is-${one.group}${one.on ? ' on' : ''}`
        if (one.on) link.setAttribute('aria-current', 'true')
        else link.removeAttribute('aria-current')
        if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
        actionsIn(item, one)
      },
    )
  }

  /** What the SMART QUEUE shows, per project, as the window keeps it (`queueViews`). */
  const scoped = new Map()
  let shownProject = ''
  return {
    node,
    hidesFinished: () => hideFinished,
    /** The queue's filter in the project named: `all` where nobody said otherwise. */
    scope: (project) => scoped.get(project) ?? 'all',
    update(view) {
      const waiting = view?.waiting === true
      const has = view !== null && !waiting
      empty.hidden = has
      classOn(empty, 'ld-s', waiting)
      textIn(empty, waiting ? 'Loading agents…' : 'No project is open here.')
      for (const one of [title, working, look.node, own.node]) one.hidden = !has
      if (!has) return
      last = view
      shownProject = view.project
      textIn(title, view.project)
      if (start.getAttribute('href') !== view.started) start.setAttribute('href', view.started)
      more.setAttribute('aria-label', `More for ${view.project}`)
      textIn(
        agentCount,
        view.agents.length !== view.all
          ? `${view.agents.length} of ${view.all}`
          : view.all === 0
            ? ''
            : String(view.all),
      )
      none.hidden = view.agents.length > 0
      classOn(none, 'ld-s', view.reading === true)
      textIn(
        none,
        view.reading === true
          ? 'Loading agents…'
          : view.all === 0
            ? 'No agents here yet.'
            : `${view.all} finished and hidden.`,
      )
      drawAgents(list, view.agents)
      finished = view.done
      closeDone.hidden =
        !ctx || !finished.some((one) => standing(one.row, 'remove', ctx.session()).kind === 'yes')
      // Always there, as the window's: with nothing waiting its heading says so, folded.
      queue.count(
        view.queued,
        view.paused ? 'paused' : view.queueSaid || (view.reading ? '' : 'Nothing waits'),
        { stays: view.paused, none: view.queued === 0 && !view.paused },
      )
      plan.hidden = view.plan === ''
      if (view.plan !== '' && plan.getAttribute('href') !== view.plan)
        plan.setAttribute('href', view.plan)
      plan.setAttribute('aria-expanded', String(view.planned))
      scopes.hidden = view.queued < 2 && view.scope === 'all'
      tools.hidden = scopes.hidden && plan.hidden
      keyed(
        scopes,
        QUEUE_SCOPES,
        (one) => one,
        (one) =>
          button(one, {
            kind: 'chip',
            does: () => {
              scoped.set(shownProject, one)
              ctx?.paint()
            },
          }),
        (chip, one) => chip.setAttribute('aria-pressed', String(one === view.scope)),
      )
      queueNone.hidden = view.queue.length > 0 || view.reading === true
      textIn(queueNone, view.queued === 0 ? 'Nothing waits to start.' : 'Nothing is next.')
      keyed(
        queued,
        view.queue,
        (one) => one.key,
        () => {
          const item = el('li')
          const link = el('a', { class: 'qi' })
          const top = into(el('span', { class: 'qi-1' }), el('span', { class: 'qi-stem' }))
          into(top, el('span', { class: 'mk', attrs: { 'aria-hidden': 'true' } }), el('b'))
          into(top, el('span', { class: 'qi-when' }))
          const says = into(
            el('span', { class: 'qi-why' }),
            el('span', { class: 'qi-bars' }),
            el('span'),
          )
          const told = into(
            el('span', { class: 'qi-told' }),
            el('span', { class: 'qi-bars' }),
            el('span'),
          )
          into(link, top, says, told)
          return into(item, link, queueActs(item))
        },
        (item, one) => {
          const link = item.firstChild
          const [top, says, told] = link.children
          const stem = top.querySelector('.qi-stem')
          const mark = top.querySelector('.mk')
          const name = top.querySelector('b')
          const when = top.querySelector('.qi-when')
          textIn(stem, one.stem)
          textIn(mark, one.glyph)
          mark.className = `mk mk-${one.tone}`
          textIn(name, one.name)
          clashIn(item, top, one.row.task)
          textIn(when, one.when)
          textIn(says.firstChild, one.bars)
          textIn(says.lastChild, one.says)
          told.hidden = one.told === ''
          textIn(told.firstChild, one.bars)
          textIn(told.lastChild, one.told)
          classOn(link, 'on', one.on)
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
          item.tadeRow = one
          item.tadeActs.update(one)
        },
      )
      // AUTOMATIONS as the window's: a mark, the name, when it next runs; paused ones faded.
      const off = view.clocks.filter((one) => one.paused).length
      const bad = view.clocks.filter((one) => one.bad).length
      clocks.count(
        view.clocks.length,
        bad > 0
          ? `${bad} not looking`
          : view.clocksSaid ||
              (off > 0 ? `${off} paused` : view.clocks.length > 0 || view.reading ? '' : 'None'),
        {
          need: bad > 0,
          stays: bad > 0,
          none: view.clocks.length === 0 && view.reading !== true,
        },
      )
      clocksNone.hidden = view.clocks.length > 0 || view.reading === true
      const session = ctx?.session()
      const may = {
        clock:
          !!session && view.host !== null && standingOn(view.host, 'clock', session).kind === 'yes',
      }
      keyed(
        clockList,
        view.clocks,
        (one) => one.key,
        () => {
          const item = el('li')
          const row = el('button', { class: 'ci', attrs: { type: 'button' } })
          into(
            row,
            el('span', { class: 'mk', attrs: { 'aria-hidden': 'true' } }),
            into(el('span', { class: 'ci-w' }), el('b'), el('span', { class: 'ci-said' })),
            el('span', { class: 'ci-when' }),
          )
          row.addEventListener('click', () =>
            sectionsRead().then((m) => m.clockMenu(ctx, item.tadeClock, row)),
          )
          return into(item, row, clockActs(item))
        },
        (item, one) => {
          const [mark, words, when] = item.firstChild.children
          item.tadeClock = { ...one, project: view.project, host: view.host }
          textIn(mark, clockMark(one))
          textIn(words.firstChild, one.name)
          textIn(words.lastChild, one.clock.when)
          const next = one.clock.next
          textIn(
            when,
            one.paused ? 'paused' : next === null ? 'done' : momentSaid(next, Date.now()),
          )
          classOn(item.firstChild, 'is-bad', one.bad)
          classOn(item.firstChild, 'is-off', one.paused)
          item.tadeActs.update(one, may)
        },
      )
      saidShown(view)
      linksShown(view)
      listsShown(view.project)
      sectionAsked(view)
    },
  }
}
