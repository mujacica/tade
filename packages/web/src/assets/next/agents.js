// The agents sidebar: one project's, as the window's side draws it — AGENTS,
// SMART QUEUE, AUTOMATIONS, CHANGES, FILES, NOTES and GIT, in its order
// and its words (`view/sidebar.ts`) — and the project tabs over it. `agentsView`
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
import { todoCount } from './todo-read.js'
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
  ).length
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
    clocks: host === null ? [] : clocksOf(host, now).filter((one) => !leaving.has(one.key)),
    // CHANGES, FILES, NOTES and GIT, as the window's side heads them: each opens in place, and
    // what is chosen in it opens in the pane beside (`side-sections.js`).
    links: [
      { key: 'todos', word: 'To-do', n: null, said: '' },
      { key: 'docs', word: 'Documents', n: null, said: '' },
      {
        key: 'changes',
        word: 'Changes',
        n: branch?.dirty ?? null,
        said: branch?.base ? `vs ${branch.base.replace(/^origin\//, '')}` : '',
      },
      { key: 'files', word: 'Files', n: null, said: '' },
      { key: 'notes', word: 'Notes', n: notes, said: '' },
      {
        key: 'git',
        word: 'Git',
        n: null,
        said: branch === null ? '' : [branch.name, branch.head].filter(Boolean).join(' · '),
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

/** A heading that folds what is under it, with its count beside its word. */
function sectionOf(word, open = true) {
  const node = el('section', { class: 'sb' })
  const head = el('button', { class: 'sb-h', attrs: { type: 'button' } })
  into(
    head,
    icon('chevron'),
    el('span', { class: 'sb-w', text: word }),
    el('span', { class: 'sb-n' }),
    el('span', { class: 'sb-r' }),
  )
  const body = el('div', { class: 'sb-body' })
  let shut = !open
  const fold = () => {
    head.setAttribute('aria-expanded', shut ? 'false' : 'true')
    classOn(node, 'is-shut', shut)
    body.hidden = shut
  }
  head.addEventListener('click', () => {
    shut = !shut
    fold()
    node.tadeFolded?.(shut)
  })
  fold()
  into(node, head, body)
  return {
    node,
    body,
    head,
    // A count of none is not drawn: an empty section's heading says so by itself (Amir).
    count(n, right = '') {
      textIn(head.children[2], n === null || n === undefined || n === 0 ? '' : String(n))
      textIn(head.children[3], right)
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
  // + at the end of AGENTS, as the window draws it (`AGENTS 9 … +`).
  const start = el('a', { class: 'side-add', attrs: { 'aria-label': 'Start an agent' } })
  start.textContent = '+'
  const agents = sectionOf('Agents')
  const list = el('ol', { class: 'ag-list' })
  const none = el('p', { class: 'sb-none', text: 'Nobody is working here.' })
  into(agents.body, list, none)
  let finished = []
  const hideDone = button('', {
    kind: 'bare side-head-act',
    icon: 'filter',
    label: 'Hide finished agents',
    does: () => {
      hideFinished = !hideFinished
      keepFinishedFilter(hideFinished)
      ctx?.paint()
    },
  })
  const closeDone = button('', {
    kind: 'bare side-head-act',
    icon: 'close',
    label: 'Remove finished agents',
    does: () => pane?.cleanup(finished),
  })
  const agentHead = el('div', { class: 'side-section-head' })
  agents.head.before(agentHead)
  into(agentHead, agents.head, hideDone, closeDone, start)
  const queue = sectionOf('Smart queue')
  const queued = el('ol', { class: 'q-list' })
  queue.body.append(queued)
  const clocks = sectionOf('Automations', false)
  const clockList = el('ol', { class: 'c-list' })
  clocks.body.append(clockList)
  // The filter over the queue, and its plan, as the window's pair of chips (`queueControls`):
  // one small `all · next` toggle beside `plan`, on a row under both where the list is narrow.
  const scopes = el('div', { class: 'q-scopes', attrs: { role: 'group', 'aria-label': 'Show' } })
  const plan = el('a', { class: 'q-plan', text: 'plan' })
  const queueHead = el('div', { class: 'side-section-head' })
  const queueTop = el('div', { class: 'q-head' })
  queue.head.before(queueTop)
  queueTop.append(queueHead)
  into(queueHead, queue.head, scopes, plan)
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
  // CHANGES, FILES, NOTES and GIT, folded as the window's; what is under each is read once it opens.
  const work = el('div', { class: 'w-links' })
  const parts = new Map()
  const partOf = (key, word) => {
    const one = sectionOf(word, false)
    one.node.dataset.section = key
    one.drawn = null
    one.node.tadeFolded = (shut) => {
      if (!shut) sectionsShown(one, key)
    }
    parts.set(key, one)
    return one.node
  }
  into(
    work,
    partOf('todos', 'To-do'),
    partOf('docs', 'Documents'),
    partOf('changes', 'Changes'),
    partOf('files', 'Files'),
    partOf('notes', 'Notes'),
    partOf('git', 'Git'),
  )
  clocks.node.dataset.section = 'automations'
  // The extensions' own sections under GIT (`side-lists.js`): read once a project is shown.
  const lists = el('div', { class: 'side-lists-at' })
  let listed = null
  const empty = el('p', { class: 'sb-none side-empty', text: 'No project is open here.' })
  into(node, title, agents.node, queue.node, clocks.node, work, lists, empty)
  let last = null
  /** Read what draws a work section, then draw it under its heading. */
  function sectionsShown(one, key) {
    if (one.drawn === null) {
      one.drawn = 'reading'
      sectionsRead()
        .then((m) => {
          one.drawn = m.sectionOf(ctx, key)
          one.body.replaceChildren(one.drawn.node)
          if (last !== null) one.drawn.update(last)
        })
        .catch((err) => {
          one.drawn = null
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

  /** Where the address or the pane names a section, it is opened, and brought into view once. */
  let broughtTo = null
  function sectionAsked(view) {
    const key = view.section
    if (key === null) {
      broughtTo = null
      return
    }
    const one = key === 'automations' ? clocks : parts.get(key)
    if (one === undefined) return
    if (one.open() && key !== 'automations') sectionsShown(one, key)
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
      for (const one of [title, agents.node, queue.node, clocks.node, work]) one.hidden = !has
      if (!has) return
      last = view
      shownProject = view.project
      textIn(title, view.project)
      if (start.getAttribute('href') !== view.started) start.setAttribute('href', view.started)
      agents.count(
        view.agents.length === view.all ? view.all : `${view.agents.length} of ${view.all}`,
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
      hideDone.hidden = finished.length === 0 && !view.hideFinished
      hideDone.setAttribute('aria-pressed', String(view.hideFinished))
      closeDone.hidden =
        !ctx || !finished.some((one) => standing(one.row, 'remove', ctx.session()).kind === 'yes')
      // Always there, as the window's: with nothing waiting its heading says so, folded.
      queue.count(view.queued, view.paused ? 'paused' : '')
      plan.hidden = view.plan === ''
      if (view.plan !== '' && plan.getAttribute('href') !== view.plan)
        plan.setAttribute('href', view.plan)
      plan.setAttribute('aria-expanded', String(view.planned))
      scopes.hidden = view.queued < 2 && view.scope === 'all'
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
        bad > 0 ? `${bad} not looking` : off === 0 ? '' : `${off} paused`,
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
      for (const one of view.links) {
        const part = parts.get(one.key)
        // The to-do heading is counted while folded too; its list shares the same read when open.
        const n = one.key === 'todos' && ctx ? todoCount(ctx, view.project) : one.n
        part.count(n, one.said)
        if (part.drawn !== null && part.drawn !== 'reading' && !part.shut()) part.drawn.update(view)
      }
      listsShown(view.project)
      sectionAsked(view)
    },
  }
}
