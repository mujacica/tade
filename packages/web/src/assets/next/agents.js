// The agents sidebar: one project's, as the window's side draws it — AGENTS,
// SMART QUEUE, AUTOMATIONS, then links to its work — and the project tabs over
// it. `agentsView` and `tabsView` are pure (`test/desk-agents.test.ts`); the
// two nodes are below them.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { agentCost, agentTokens, workedElapsed } from '../figures.js'
import { icon } from '../icons.js'
import { standing } from './acts.js'
import { finishedAgent, hidesFinished, keepFinishedFilter, showsAgent } from './agent-lifecycle.js'
import { rowActions } from './agent-row-actions.js'
import { rowMark, sorted } from './folds.js'
import { button, MARK_GLYPHS, markIn, markOf } from './make.js'
import { HOME, pathOf, treePlace } from './place.js'
import { clocksOf, hostsOf, queueView } from './work.js'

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
 * wheel, so two projects on one page never wear the same.
 */
export function tabsView(names, rows, chosen, place) {
  return names.map((name, at) => ({
    key: name,
    name,
    accent: at % 8,
    on: name === chosen,
    counts: countsOf(rows, name),
    href: pathOf({ ...HOME, view: 'agents', project: name, task: place.task }),
  }))
}

/** One project's sidebar: its agents, its queue, its schedules and where its work is. */
export function agentsView(store, rows, project, place, now, hideFinished = false) {
  if (project === null) return null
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
    return {
      key: row.key,
      row,
      group,
      name: row.name,
      tokens: agentTokens(facts?.spend),
      runtime: agentCost(facts?.spend, elapsed, worked?.unknown === true),
      what:
        group === 'done' && row.group === 'review'
          ? `Finished · ${row.what}`
          : row.task?.mark === 'parked'
            ? 'Parked'
            : group === 'off'
              ? row.task?.lane === 'none' && row.task?.starts === 0
                ? 'Not started'
                : 'Stopped'
              : row.what,
      on: row.id === place.task,
      href: pathOf({ ...HOME, view: 'agents', project, task: row.id }),
    }
  }
  const finished = done.map(asAgent)
  const host = hostsOf(store, { ...HOME, projects: [project] })[0] ?? null
  const queue = host === null ? null : queueView(host, rows, now)
  const branch = host?.desk?.branch ?? null
  const tree = { project, of: '' }
  return {
    project,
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
    queue:
      queue === null
        ? []
        : [...queue.items, ...queue.aside].map((one) => ({
            key: one.key,
            row: one.row,
            name: one.row.name,
            why: one.why,
            href: pathOf({ ...HOME, view: 'agents', project, task: one.row.id }),
          })),
    paused: queue?.paused !== null && queue?.paused !== undefined,
    clocks: host === null ? [] : clocksOf(host, now),
    links: [
      {
        key: 'changes',
        word: 'Changes',
        said: branch?.dirty ? String(branch.dirty) : '',
        href: pathOf(treePlace(HOME, tree, 'changes')),
      },
      { key: 'files', word: 'Files', said: '', href: pathOf(treePlace(HOME, tree, 'files')) },
      {
        key: 'commits',
        word: 'Git',
        said: branch === null ? '' : [branch.name, branch.head].filter(Boolean).join(' · '),
        href: pathOf(treePlace(HOME, tree, 'commits')),
      },
      {
        key: 'overview',
        word: 'Overview',
        said: '',
        href: pathOf({ ...HOME, view: 'project', project }),
      },
      { key: 'notes', word: 'Notes', said: '', href: pathOf({ ...HOME, view: 'notes' }) },
      { key: 'chats', word: 'Chats', said: '', href: pathOf({ ...HOME, view: 'chats' }) },
    ],
    started: pathOf({ ...HOME, view: 'start', at: project }),
  }
}

// ── The nodes ─────────────────────────────────────────────────────────────────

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

/** The project tabs: a row along the top, scrolling sideways where there are many. */
export function projectTabsOf() {
  const node = el('nav', { class: 'ptabs', attrs: { 'aria-label': 'Projects' } })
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
          const link = el('a', { class: 'ptab' })
          into(
            link,
            el('span', { class: 'pdot', attrs: { 'aria-hidden': 'true' } }),
            el('span', { class: 'ptab-name' }),
            el('span', { class: 'ptab-n' }),
          )
          return link
        },
        (link, one) => {
          const [dot, name, n] = link.children
          dot.className = `pdot accent-${one.accent}`
          textIn(name, one.name)
          counted(n, one.counts)
          classOn(link, 'on', one.on)
          if (one.on) link.setAttribute('aria-current', 'page')
          else link.removeAttribute('aria-current')
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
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
  })
  fold()
  into(node, head, body)
  return {
    node,
    body,
    head,
    count(n, right = '') {
      textIn(head.children[2], n === null ? '' : String(n))
      textIn(head.children[3], right)
    },
  }
}

/** The sidebar: one project's agents, queue, schedules and work. */
export function agentsSideOf(ctx, pane) {
  let hideFinished = hidesFinished()
  const node = el('aside', { class: 'side', attrs: { 'aria-label': 'Agents' } })
  const head = el('div', { class: 'side-head' })
  // The page's one top heading wherever the sidebar is what is shown: off the
  // Inbox, whose list has the other, and never beside it.
  const title = el('h2', { class: 'side-title', attrs: { 'aria-level': '1' } })
  const start = el('a', { class: 'side-add', attrs: { 'aria-label': 'Start an agent' } })
  start.textContent = '+'
  into(head, title, start)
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
  into(agentHead, agents.head, hideDone, closeDone)
  const queue = sectionOf('Smart queue')
  const queued = el('ol', { class: 'q-list' })
  queue.body.append(queued)
  const clocks = sectionOf('Automations', false)
  const clockList = el('ol', { class: 'c-list' })
  clocks.body.append(clockList)
  const work = sectionOf('Work')
  const links = el('ul', { class: 'w-links' })
  work.body.append(links)
  const empty = el('p', { class: 'sb-none side-empty', text: 'No project is open here.' })
  into(node, head, agents.node, queue.node, clocks.node, work.node, empty)

  function actionsFor(item, quick = false) {
    item.classList.add('side-row')
    item.tadeActions = rowActions(item, ctx, pane, quick)
    return item.tadeActions.node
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
        into(what, el('span', { class: 'ag-w' }), el('span', { class: 'ag-r' }))
        into(link, markOf('off'), top, what)
        return into(item, link, actionsFor(item, true))
      },
      (item, one) => {
        const link = item.firstChild
        const [mark, top, what] = link.children
        markIn(mark, one.group === 'done' ? 'done' : rowMark(one.row))
        textIn(top.firstChild, one.name)
        textIn(top.lastChild, one.tokens)
        textIn(what.firstChild, one.what)
        textIn(what.lastChild, one.runtime)
        link.className = `ag is-${one.group}${one.on ? ' on' : ''}`
        if (one.on) link.setAttribute('aria-current', 'true')
        else link.removeAttribute('aria-current')
        if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
        actionsIn(item, one)
      },
    )
  }

  return {
    node,
    hidesFinished: () => hideFinished,
    update(view) {
      const has = view !== null
      empty.hidden = has
      for (const one of [head, agents.node, queue.node, clocks.node, work.node]) one.hidden = !has
      if (!has) return
      textIn(title, view.project)
      if (start.getAttribute('href') !== view.started) start.setAttribute('href', view.started)
      agents.count(
        view.agents.length === view.all ? view.all : `${view.agents.length} of ${view.all}`,
      )
      none.hidden = view.agents.length > 0
      textIn(none, view.all === 0 ? 'No agents here yet.' : `${view.all} finished and hidden.`)
      drawAgents(list, view.agents)
      finished = view.done
      hideDone.hidden = finished.length === 0 && !view.hideFinished
      hideDone.setAttribute('aria-pressed', String(view.hideFinished))
      closeDone.hidden =
        !ctx || !finished.some((one) => standing(one.row, 'remove', ctx.session()).kind === 'yes')
      queue.node.hidden = view.queue.length === 0
      queue.count(view.queue.length, view.paused ? 'paused' : '')
      keyed(
        queued,
        view.queue,
        (one) => one.key,
        () => {
          const item = el('li')
          const link = el('a', { class: 'qi' })
          into(
            link,
            el('span', {
              class: 'mk mk-queue',
              text: MARK_GLYPHS.queue,
              attrs: { 'aria-hidden': 'true' },
            }),
            el('b'),
            el('span', { class: 'qi-why' }),
          )
          return into(item, link, actionsFor(item))
        },
        (item, one) => {
          const link = item.firstChild
          const group = rowMark(one.row) === 'parked' ? 'parked' : 'queue'
          textIn(link.children[0], MARK_GLYPHS[group])
          link.children[0].className = `mk mk-${group}`
          textIn(link.children[1], one.name)
          textIn(link.children[2], one.why)
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
          actionsIn(item, one)
        },
      )
      clocks.node.hidden = view.clocks.length === 0
      const off = view.clocks.filter((one) => one.paused).length
      clocks.count(view.clocks.length, off === 0 ? '' : `${off} paused`)
      keyed(
        clockList,
        view.clocks,
        (one) => one.key,
        () => into(el('li', { class: 'ci' }), el('span'), el('span', { class: 'ci-when' })),
        (item, one) => {
          textIn(item.firstChild, one.name)
          textIn(item.lastChild, one.paused ? 'paused' : one.clock.when)
          classOn(item, 'is-bad', one.bad)
        },
      )
      keyed(
        links,
        view.links,
        (one) => one.key,
        () => {
          const item = el('li')
          const link = el('a', { class: 'wl' })
          into(link, el('span'), el('span', { class: 'wl-s' }))
          item.append(link)
          return item
        },
        (item, one) => {
          const link = item.firstChild
          textIn(link.firstChild, one.word)
          textIn(link.lastChild, one.said)
          if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
        },
      )
    },
  }
}
