// What the Queue, the Projects list and a project's screen draw, worked out
// from what the stream sent. Pure, like `folds.js`: rows in, words and lists
// out, held by `test/desk-work.test.ts`, the time it takes included.
//
// What the machine did not say — an older Tade, a look not made yet — is said
// as not known, never as nothing.

import { money, onPlan, shortClockOf } from '../figures.js'
import { joined, queueSaid } from '../glyphs.js'
import { byText, projectsOf, rowsOf } from '../store.js'
import { finishedAgent, isOver } from './agent-lifecycle.js'
import { nameOf, rowMark, sorted, titleOf } from './folds.js'
import { inFilter } from './place.js'
import { worksIn } from './queue-tree.js'

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))
const dayOf = (at) => new Date(at).toDateString()

/** A moment in words: the time today, the day as well on any other. */
export function momentSaid(at, now) {
  const when = typeof at === 'string' ? Date.parse(at) : at
  if (when === null || when === undefined || Number.isNaN(when)) return ''
  const clock = shortClockOf(when)
  if (dayOf(when) === dayOf(now)) return clock
  const day = new Date(when).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  return `${clock} on ${day}`
}

/**
 * The projects closed on the machine that still have queued work, inside the
 * filter: that work is in no queue until the project is opened, so each is one
 * line rather than nothing at all. Only what the machine counted (`counts.queued`).
 */
export function closedWaiting(store, place) {
  const out = []
  for (const row of rowsOf(store, 'projects')) {
    const n = row.counts?.queued ?? 0
    if (row.open !== false || n === 0) continue
    if (!inFilter(place, { project: row.name })) continue
    out.push({ key: row.name, project: row.name, n })
  }
  return out.sort((a, b) => b.n - a.n || a.key.localeCompare(b.key))
}

/** One closed project's waiting work, in a sentence. */
export const closedWaitingSaid = (one) =>
  `${one.project} is closed here: ${one.n} ${one.n === 1 ? 'waits' : 'wait'} until it is opened`

/** Every project open on the machine, inside the filter: what the machine says of it. */
export function hostsOf(store, place) {
  const hosts = []
  for (const row of projectsOf(store)) {
    const host = {
      key: row.name,
      project: row.name,
      row,
      desk: row.desk ?? null,
    }
    if (inFilter(place, host)) hosts.push(host)
  }
  return hosts.sort((a, b) => byText(a.project, b.project))
}

/** Queued work that takes no turn until a person, or what stopped it, lets it: held or parked. */
const isAside = ({ queued: { state } }) =>
  state.kind === 'held' || (state.kind === 'paused' && (state.parked || state.all !== true))

const LAST = 1e9
const byPlace = (a, b) =>
  (a.queued.place ?? a.queued.order ?? LAST) - (b.queued.place ?? b.queued.order ?? LAST) ||
  byText(a.key, b.key)

/**
 * The agents one project has going, by what each is doing. Every
 * one counts against its limit (`desk.running`), so what neither works nor waits
 * on somebody is the rest of that count, and a machine that does not say it has none.
 */
export function agentsOf(host, rows) {
  const mine = rows.filter((row) => row.task !== null && row.project === host.project)
  const work = mine.filter((row) => row.group === 'work').length
  const wait = mine.filter(
    (row) => row.group === 'need' && row.task.lane === 'running' && row.task.finished !== true,
  ).length
  return { work, wait, idle: Math.max(0, (host.desk?.running ?? 0) - work - wait) }
}

/** Those agents in words, said the same way wherever they are counted. */
export const agentsSaid = ({ work, wait, idle }) =>
  parts([
    some(work, 'working'),
    wait === 0 ? '' : wait === 1 ? '1 waits for you' : `${wait} wait for you`,
    some(idle, 'idle'),
  ]) || 'nobody working'

/**
 * One project's queue: what waits, in the order it starts, then
 * what is held or parked.
 */
export function queueView(host, rows, now) {
  const mine = rows
    .filter((row) => row.queued !== null && row.project === host.project)
    .sort(byPlace)
  const held = mine.filter(isAside)
  const list = mine.filter((row) => !isAside(row))
  const said = host.desk?.queue ?? null
  // An older Tade says nothing of its queue, but a row of it still says it is paused.
  const paused =
    said !== null
      ? said.paused
      : list.some((row) => row.queued.state.kind === 'paused')
        ? { by: null, at: null, everywhere: false }
        : null
  const ready = list.filter((row) => row.queued.state.kind === 'ready')
  const limit = host.desk?.limit ?? null
  const running = host.desk?.running ?? null
  const room = host.desk === null ? null : limit === null ? LAST : Math.max(0, limit - running)
  const about = { paused, room, limit, running, now }
  const planned = new Map((said?.planned ?? []).map((one) => [one.task, one.route?.words]))
  const items = list.map((row, at) => ({
    key: row.key,
    row,
    n: at + 1,
    you: (row.queued.state.approval ?? []).length > 0,
    docs: docsFor(row, rows),
    stands: whySaid(row, { ...about, turn: ready.indexOf(row) }),
    route: planned.get(row.id) ?? '',
  }))
  return {
    key: host.key,
    host,
    agents: agentsOf(host, rows),
    paused,
    items,
    aside: held.map((row) => ({
      key: row.key,
      row,
      n: null,
      you: row.queued.state.kind === 'held',
      stands: whySaid(row, about),
      route: planned.get(row.id) ?? '',
    })),
  }
}

/** The documents a queued row waits for a person to approve, where they are here. */
function docsFor(row, rows) {
  const on = row.queued.state.approval ?? []
  if (on.length === 0) return []
  return rows.filter((one) => one.kind === 'doc' && on.includes(one.doc.task))
}

/** Why one piece has not started, in one line. */
function whySaid(row, about) {
  const { state } = row.queued
  if (row.starting) return row.what
  switch (state.kind) {
    case 'ready':
      if (about.paused !== null) return 'Ready, but this queue is paused'
      if (about.room === null) return about.turn === 0 ? 'Starts next' : 'Ready, waits for its turn'
      if (about.turn < about.room) return 'Starts in a moment'
      return about.turn === 0
        ? 'Starts next, when an agent here finishes'
        : 'Ready, waits for its turn'
    case 'waiting':
      return waitSaid(state)
    case 'held':
      return `Tade holds it: ${state.because}`
    case 'scheduled':
      return `Starts at ${momentSaid(state.at, about.now)}`
    case 'paused':
      if (state.parked) return 'Parked: it starts only once you put it back'
      return state.all === true
        ? 'This queue is paused'
        : 'Held: it starts only once you put it back'
    default: {
      const words = queueSaid(state, (at) => momentSaid(at, about.now))
      return words[0].toUpperCase() + words.slice(1)
    }
  }
}

function waitSaid(state) {
  const yours = state.approval ?? []
  const rest = state.on.filter((id) => !yours.includes(id))
  const parts = []
  if (yours.length > 0) parts.push(`for you to approve what ${joined(yours.map(nameOf))} wrote`)
  if (rest.length > 0) parts.push(`for ${joined(rest.map(nameOf))} to finish`)
  return parts.length > 0 ? `Waits ${parts.join(', and ')}` : 'Waits'
}

/** Who paused a queue and when, and how to let it go where its Resume is not here: the band over it. */
export function pausedSaid(view, now, press) {
  const { paused, host } = view
  if (paused === null) return ''
  const by = paused.by === null ? 'Paused' : `Paused by ${paused.by}`
  const at = paused.at === null ? '' : ` at ${momentSaid(paused.at, now)}`
  const all = paused.everywhere ? ', with every project’s queue' : ''
  return `${by}${at}${all}.${press ? '' : ` Tell Tade to resume ${host.project}.`}`
}

const some = (n, word) => (n === 0 ? '' : `${n} ${word}`)
export const parts = (list) => list.filter((one) => one !== '').join(', ')

/** How a project's own checks last answered in its checkout, and each check's newest run. */
export function checksOf(host, now) {
  const trees = host.row.checks
  if (trees === null || trees === undefined) {
    return { said: 'Not read yet', bad: false, list: [], none: 'Not read yet.' }
  }
  const tracks = trees.find((one) => one.task === null)?.checks ?? []
  if (tracks.length === 0) {
    const none = 'No run of them is recorded in its checkout.'
    return { said: 'None run', bad: false, list: [], none }
  }
  const list = tracks.map((one) => {
    const last = one.runs.at(-1) ?? null
    const state = one.streak?.state ?? null
    const word = state === 'pass' ? 'passed' : state === 'fail' ? 'red' : 'no answer yet'
    const since = state === 'fail' ? `, red since ${momentSaid(one.streak.since, now)}` : ''
    return {
      key: one.check,
      name: one.check,
      bad: state === 'fail' && one.required,
      group: state === 'pass' ? 'review' : state === 'fail' ? 'fail' : 'idle',
      said: parts([
        capital(`${word}${since}`),
        last === null || last.at === null ? '' : `last run ${momentSaid(last.at, now)}`,
        last === null || last.ms === null ? '' : tookSaid(last.ms),
        one.by === null ? '' : `asked for by ${one.by}`,
        one.required ? '' : 'not required',
      ]),
    }
  })
  const red = list.filter((one) => one.bad).map((one) => one.name)
  const silent = list.filter((one) => one.group === 'idle').length
  const said =
    red.length > 0
      ? `Red: ${red.join(', ')}`
      : silent === list.length
        ? 'No answer yet'
        : silent > 0
          ? `Passed, ${silent} with no answer`
          : 'All passed'
  return { said, bad: red.length > 0, list, none: '' }
}

function tookSaid(ms) {
  const seconds = Math.round(ms / 1_000)
  return seconds < 90 ? `took ${seconds} s` : `took ${Math.round(seconds / 60)} min`
}

const NO_COST = 'none recorded'

/**
 * What was spent, in words, and over `when` (` today`): unknown, none recorded,
 * or a figure with its mark. What plans covered is what it would have cost at
 * list price and nobody was billed, so it says so and is never read as money
 * spent: `$4.50 today · ≈$0.40 on plans, not billed`.
 */
export function costSaid(spend, when = '') {
  if (spend === null || spend === undefined) return `not read yet${when}`
  const { said } = money(spend)
  const plan = onPlan(spend)
  const covered = plan === null ? '' : `${plan.floor ? plan.said : `≈${plan.said}`}`
  if (said === '—')
    return plan === null ? `${NO_COST}${when}` : `${covered}${when} on plans, not billed`
  return plan === null ? `${said}${when}` : `${said}${when} · ${covered} on plans, not billed`
}

/** A project's own facts, as its page opens them. */
export function factsFor(host) {
  const { desk } = host
  if (desk === null) {
    const under = 'This machine runs an older Tade, which does not say'
    return [{ key: 'Branch', said: 'Not known', under }]
  }
  return [
    branchFact(desk.branch),
    {
      key: 'Agents',
      said: desk.limit === null ? 'No limit' : `${desk.limit} at once at most`,
      under: '',
    },
    {
      key: 'Cost',
      said: capital(costSaid(desk.today, ' today')),
      under: capital(costSaid(desk.week, ' in 7 days')),
    },
  ]
}

function branchFact(branch) {
  if (branch === null) {
    return {
      key: 'Branch',
      said: 'Not known',
      under: 'No agent works in it, so it was not looked at',
    }
  }
  return {
    key: 'Branch',
    said: branch.head === null ? branch.name : `${branch.name} at ${branch.head}`,
    under: parts([
      branch.base === null
        ? 'no branch to compare it with'
        : branch.ahead === null
          ? `cannot tell how far ahead of ${branch.base}`
          : branch.ahead === 0
            ? `nothing ahead of ${branch.base}`
            : `${branch.ahead} ahead of ${branch.base}`,
      branch.dirty === null
        ? 'cannot tell what is uncommitted'
        : branch.dirty === 0
          ? 'nothing uncommitted'
          : `${branch.dirty} ${branch.dirty === 1 ? 'file' : 'files'} not committed`,
    ]),
  }
}

/** One schedule or watch, as its row says it. */
export function clocksOf(host, now) {
  return (host.desk?.clocks ?? []).map((one) => ({
    key: one.id,
    clock: one,
    name: one.name?.words ?? one.id,
    paused: one.paused,
    bad: !one.paused && one.last?.failed === true,
    said: parts([one.when, one.does, one.planned?.words ?? '']),
    when: one.paused
      ? one.turned === null
        ? 'Paused'
        : `Paused by ${one.turned.by} at ${momentSaid(one.turned.at, now)}`
      : parts([
          one.next === null ? 'Nothing left to run' : `Next at ${momentSaid(one.next, now)}`,
          one.last === null
            ? 'not run yet'
            : one.last.failed
              ? `its last look, at ${momentSaid(one.last.at, now)}, failed`
              : `last at ${momentSaid(one.last.at, now)}`,
        ]),
  }))
}

const OVER_WORDS = { done: 'Finished', parked: 'Parked' }

/** What is over: finished today first, then whatever else finished, stopped or was put away. */
export function overOf(host, rows, now) {
  const today = (host.desk?.finished ?? []).flatMap((one) => {
    const row = rows.find((each) => each.id === one.task) ?? null
    // Finished, then given more to do: it is in the plan again.
    if (row !== null && !isOver(row)) return []
    return {
      key: one.task,
      name: titleOf(row, one.task),
      said: `Finished ${momentSaid(one.at, now)}, said by ${one.by}`,
      mark: 'done',
      today: true,
      row,
    }
  })
  const had = new Set(today.map((one) => one.key))
  const rest = rows
    .filter((row) => worksIn(row, host.project) && !had.has(row.id))
    .filter(isOver)
    .sort(sorted)
    .map((row) => {
      const mark = finishedAgent(row) ? 'done' : rowMark(row)
      const at = row.at === null ? '' : momentSaid(row.at, now)
      const said = [OVER_WORDS[mark] ?? 'Stopped', at].filter(Boolean).join(' ')
      return { key: row.id, name: titleOf(row, row.id), said, mark, today: false, row }
    })
  return [...today, ...rest]
}

/** The groups of what is listed on a project's page, in order. */
const WORK = [
  { key: 'need', word: 'Needs you' },
  { key: 'fail', word: 'Failed' },
  { key: 'review', word: 'Open for review' },
  { key: 'work', word: 'Working' },
  { key: 'idle', word: 'Idle' },
]

/**
 * One project, whole. Where it is open here its tasks are its plan's (`queue-part.js`), so what is
 * listed is the rest: a document to decide, a review, a request. Elsewhere all of it is listed.
 */
export function projectView(store, rows, name, place, now) {
  const mine = rows
    .filter((row) => row.project === name && inFilter({ ...place, projects: [] }, row))
    .sort(sorted)
  const host = hostsOf(store, { ...place, projects: [name] })[0] ?? null
  const listed = host === null ? mine : mine.filter((row) => !worksIn(row, name))
  return {
    name,
    here: host !== null,
    sections: WORK.map((group) => ({
      key: `w:${group.key}`,
      word: group.word,
      open: true,
      project: true,
      rows: listed.filter((row) => row.group === group.key),
    })).filter((section) => section.rows.length > 0),
    host,
    facts: host === null ? [] : factsFor(host),
    queue: host === null ? null : queueView(host, rows, now),
    clocks: host === null ? [] : clocksOf(host, now),
    over: host === null ? [] : overOf(host, rows, now),
  }
}

/** The Projects list: what needs a person first, then by name. */
export function projectsView(store, rows, place, now, inboxRows = rows) {
  const held = new Map()
  for (const host of hostsOf(store, place)) {
    const list = held.get(host.project) ?? []
    list.push(host)
    held.set(host.project, list)
  }
  return [...held]
    .map(([name, hosts]) => {
      const mine = rows.filter((row) => row.project === name && inFilter(place, row))
      const counted = inboxRows.filter((row) => row.project === name && inFilter(place, row))
      const views = hosts.map((host) => queueView(host, rows, now))
      const of = (group) => mine.filter((row) => row.group === group).length
      const sum = (pick) => views.reduce((n, view) => n + view[pick].length, 0)
      const red = hosts.filter((host) => checksOf(host, now).bad)
      const today = hosts.map((host) => host.desk?.today ?? null)
      const need = counted.filter((row) => row.group === 'need').length
      const said = parts([
        some(of('work'), 'working'),
        some(sum('items'), 'queued'),
        some(sum('aside'), 'held or parked'),
        some(of('fail'), 'failed'),
      ])
      return {
        key: name,
        name,
        need,
        paused: views.some((view) => view.paused !== null),
        red: red.length > 0 ? checksOf(red[0], now).said : '',
        said: [
          said === '' ? 'Nobody is working and nothing is queued' : said,
          ...today.map((spend) =>
            spend === null || costSaid(spend) === NO_COST ? '' : costSaid(spend, ' today'),
          ),
        ]
          .filter((one) => one !== '')
          .join('. '),
      }
    })
    .sort((a, b) => b.need - a.need || byText(a.name, b.name))
}
