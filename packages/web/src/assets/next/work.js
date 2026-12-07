// What the Queue, the Projects list and a project's screen draw, worked out
// from what the stream sent. Pure, like `folds.js`: rows in, words and lists
// out, held by `test/desk-work.test.ts`, the time it takes included.
//
// **A project is drawn once for each machine that has it**: each has its own
// queue, its own branch and its own bill, and adding them up would make a
// queue nobody has. What a machine did not say — an older Tade there, a look
// not made yet — is said as not known, never as nothing.

import { money, onPlan, shortClockOf } from '../figures.js'
import { joined, queueSaid } from '../glyphs.js'
import { storesDrawn } from '../machines.js'
import { projectsOf, rowsOf } from '../store.js'
import { keyOf, nameOf, sorted } from './folds.js'
import { inFilter, machineNamed } from './place.js'

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))
const dayOf = (at) => new Date(at).toDateString()
/** A machine at the start of a line: `This machine`, and another by its own name, never capitalised. */
const machineCalled = (machine) => (machine === '' ? 'This machine' : machine)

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
 * The projects closed on a machine that still have queued work, inside the
 * filter: that work is in no queue until the project is opened, so each is one
 * line rather than nothing at all. Only what the machine counted
 * (`counts.queued`), and only machines that answer.
 */
export function closedWaiting(store, place) {
  const out = []
  for (const one of storesDrawn(store, null)) {
    if (!one.up) continue
    for (const row of rowsOf(one.store, 'projects')) {
      const n = row.counts?.queued ?? 0
      if (row.open !== false || n === 0) continue
      if (!inFilter(place, { project: row.name, machine: one.machine })) continue
      out.push({ key: keyOf(one.machine, row.name), project: row.name, machine: one.machine, n })
    }
  }
  return out.sort((a, b) => b.n - a.n || a.key.localeCompare(b.key))
}

/** One closed project's waiting work, in a sentence. */
export const closedWaitingSaid = (one) =>
  `${one.project} is closed ${one.machine === '' ? 'here' : `on ${machineNamed(one.machine)}`}: ${
    one.n
  } ${one.n === 1 ? 'waits' : 'wait'} until it is opened`

/** Every project on every machine, inside the filter: what each machine says of it. */
export function hostsOf(store, place) {
  const hosts = []
  for (const one of storesDrawn(store, null)) {
    for (const row of projectsOf(one.store)) {
      const host = {
        key: keyOf(one.machine, row.name),
        project: row.name,
        machine: one.machine,
        up: one.up,
        row,
        desk: row.desk ?? null,
      }
      if (inFilter(place, host)) hosts.push(host)
    }
  }
  return hosts.sort((a, b) => byText(a.project, b.project) || byText(a.machine, b.machine))
}

/** Queued work that takes no turn until a person, or what stopped it, lets it: held or parked. */
const isAside = ({ queued: { state } }) =>
  state.kind === 'held' || (state.kind === 'paused' && (state.parked || state.all !== true))

const LAST = 1e9
const byPlace = (a, b) =>
  (a.queued.place ?? a.queued.order ?? LAST) - (b.queued.place ?? b.queued.order ?? LAST) ||
  byText(a.key, b.key)

/**
 * The agents one project has going on one machine, by what each is doing. Every
 * one counts against its limit (`desk.running`), so what neither works nor waits
 * on somebody is the rest of that count, and a machine that does not say it has none.
 */
export function agentsOf(host, rows) {
  const mine = rows.filter(
    (row) => row.task !== null && row.project === host.project && row.machine === host.machine,
  )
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
 * One project's queue on one machine: what waits, in the order it starts, then
 * what is held or parked, then why nothing starts where nothing can.
 */
export function queueView(host, rows, now) {
  const mine = rows
    .filter(
      (row) => row.queued !== null && row.project === host.project && row.machine === host.machine,
    )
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
  const items = list.map((row, at) => ({
    key: row.key,
    row,
    n: at + 1,
    next: paused === null && ready[0] === row,
    you: (row.queued.state.approval ?? []).length > 0,
    docs: docsFor(row, rows),
    why: whySaid(row, { ...about, turn: ready.indexOf(row) }),
  }))
  const view = {
    key: host.key,
    host,
    agents: agentsOf(host, rows),
    paused,
    items,
    aside: held.map((row) => ({
      key: row.key,
      row,
      n: null,
      next: false,
      you: row.queued.state.kind === 'held',
      why: whySaid(row, about),
    })),
    lead: leadSaid(items, held, about),
    // Whether anything in it waits on other work: the picture of what waits on
    // what (`queue-graph.js`) is read only where there is one to draw.
    chained: mine.some(
      (row) => (row.queued.waitsOn ?? []).length > 0 || row.queued.state.kind === 'waiting',
    ),
  }
  // And the rows it is drawn from, kept out of sight of anything that walks the view.
  Object.defineProperty(view, 'rows', { value: rows })
  return view
}

/** The documents a queued row waits for a person to approve, where they are here. */
function docsFor(row, rows) {
  const on = row.queued.state.approval ?? []
  if (on.length === 0) return []
  return rows.filter(
    (one) => one.kind === 'doc' && one.machine === row.machine && on.includes(one.doc.task),
  )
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
  const there = (state.there ?? []).map((one) =>
    one.silentDays !== null
      ? `${one.machine} has not been heard from in ${one.silentDays} days`
      : one.heardAt === null
        ? `${one.machine} has not been heard from yet`
        : `${one.machine} was last heard at ${shortClockOf(one.heardAt)}`,
  )
  const on = parts.length > 0 ? `Waits ${parts.join(', and ')}` : 'Waits'
  return there.length === 0 ? on : `${on}: ${there.join('; ')}`
}

/** The line over a queue: why nothing starts, or nothing where a row says what does. */
function leadSaid(items, aside, { paused }) {
  if (items.length === 0) {
    return aside.length === 0 ? 'The queue is empty.' : 'Nothing is waiting to start.'
  }
  if (paused !== null) return ''
  return items.some((one) => one.next) ? '' : `Nothing can start yet. First: ${items[0].row.name}.`
}

/** Who paused a queue, when, and how to let it go: the band over it. `press` is whether its Resume is here. */
export function pausedSaid(view, now, press) {
  const { paused, host } = view
  if (paused === null) return ''
  const by = paused.by === null ? 'Paused' : `Paused by ${paused.by}`
  const at = paused.at === null ? '' : ` at ${momentSaid(paused.at, now)}`
  const all = paused.everywhere ? ', with every project’s queue' : ''
  return `${by}${at}${all}. Nothing new starts by itself, and whoever works keeps working. ${press ? 'Press Resume, or tell' : 'Tell'} Tade to resume ${host.project}.`
}

/** The Queue screen: every project's queue that has anything in it, or is paused. */
export function queuesOf(store, rows, place, now) {
  const views = hostsOf(store, place)
    .filter((host) => host.up)
    .map((host) => queueView(host, rows, now))
    .filter((view) => view.items.length + view.aside.length > 0 || view.paused !== null)
  const of = (pick) => views.reduce((sum, view) => sum + view[pick].length, 0)
  return {
    views,
    queued: of('items'),
    aside: of('aside'),
    // The sum of what each queue under it says, so the two always agree.
    agents: views.reduce(
      (sum, { agents }) => ({
        work: sum.work + agents.work,
        wait: sum.wait + agents.wait,
        idle: sum.idle + agents.idle,
      }),
      { work: 0, wait: 0, idle: 0 },
    ),
    away: hostsOf(store, place).filter((host) => !host.up).length,
  }
}

const some = (n, word) => (n === 0 ? '' : `${n} ${word}`)
export const parts = (list) => list.filter((one) => one !== '').join(', ')

/** The Queue screen's counts, in words. */
export const countsSaid = (all) =>
  parts([
    all.queued === 0 ? 'nothing queued' : `${all.queued} queued`,
    some(all.aside, 'held or parked'),
    agentsSaid(all.agents),
  ])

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

/** The four facts at the top of a project's screen, for one machine. */
export function factsFor(host, rows, now) {
  const { desk } = host
  const older = `${machineCalled(host.machine)} runs an older Tade, which does not say`
  if (desk === null) {
    const none = host.up ? older : `${machineCalled(host.machine)} is not answering`
    return [
      { key: 'Branch', said: 'Not known', under: none, bad: false },
      { key: 'Machine', said: machineCalled(host.machine), under: '', bad: false },
      checkFact(host, now),
      { key: 'Cost', said: 'Not known', under: '', bad: false },
    ]
  }
  return [
    branchFact(desk.branch),
    {
      key: 'Machine',
      said: machineCalled(host.machine),
      under: capital(
        `${agentsSaid(agentsOf(host, rows))}, ${desk.limit === null ? 'no limit' : `${desk.limit} at most`}`,
      ),
      bad: false,
    },
    checkFact(host, now),
    {
      key: 'Cost',
      said: capital(costSaid(desk.today, ' today')),
      under: capital(costSaid(desk.week, ' in 7 days')),
      bad: false,
    },
  ]
}

function branchFact(branch) {
  if (branch === null) {
    return {
      key: 'Branch',
      said: 'Not known',
      under: 'No agent works in it, so it was not looked at',
      bad: false,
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
    bad: false,
  }
}

function checkFact(host, now) {
  const checks = checksOf(host, now)
  const n = checks.list.length
  const under = n === 0 ? '' : `${n} ${n === 1 ? 'check' : 'checks'} on record`
  return { key: 'Checks', said: checks.said, under, bad: checks.bad }
}

/** One schedule or watch, as its row says it. */
export function clocksOf(host, now) {
  return (host.desk?.clocks ?? []).map((one) => ({
    key: one.id,
    clock: one,
    name: one.name?.words ?? one.id,
    paused: one.paused,
    bad: !one.paused && one.last?.failed === true,
    said: parts([one.when, one.does]),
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

/** What finished today, newest first, each with its row where it is still here. */
export function finishedOf(host, rows, now) {
  return (host.desk?.finished ?? []).map((one) => ({
    key: one.task,
    name: nameOf(one.task),
    at: one.at,
    said: `${momentSaid(one.at, now)}, said by ${one.by}`,
    row: rows.find((row) => row.id === one.task && row.machine === host.machine) ?? null,
  }))
}

/**
 * One project at a glance, on every machine that has it: what needs you, who
 * works, what is queued and starts next, what finished today, how its checks
 * stand, the reviews open and the documents to decide — a figure each, with
 * where to look. A figure nobody could say is `null`, drawn as `—`, never 0.
 */
export function glanceOf(view, now, stands = []) {
  const mine = view.rows
  const of = (group) => mine.filter((row) => row.group === group)
  const queues = view.hosts.map((one) => one.queue)
  const said = view.hosts.every((one) => one.host.desk !== null)
  const queued = queues.reduce((n, one) => n + one.items.length + one.aside.length, 0)
  const next = queues.flatMap((one) => one.items).find((one) => one.next) ?? null
  const finished = view.hosts.reduce((n, one) => n + one.finished.length, 0)
  const docs = mine.filter((row) => row.kind === 'doc').length
  const need = of('need').length + of('fail').length
  const work = of('work').length
  return [
    {
      key: 'need',
      word: 'Needs you',
      n: need,
      said:
        need === 0
          ? 'Nothing waits on you'
          : of('fail').length > 0
            ? `${of('fail').length} failed`
            : 'Answer, approve or decide',
      tone: need > 0 ? 'need' : 'quiet',
      to: 'now',
    },
    {
      key: 'work',
      word: 'Working',
      n: work,
      said:
        work === 0
          ? of('idle').length > 0
            ? `${of('idle').length} idle`
            : 'Nobody'
          : of('idle').length > 0
            ? `${of('idle').length} idle besides`
            : 'Agents at it',
      tone: work > 0 ? 'work' : 'quiet',
      to: 'now',
    },
    {
      key: 'queue',
      word: 'Queued',
      n: said || queued > 0 ? queued : null,
      said:
        next !== null
          ? `Next: ${next.row.name}`
          : queued > 0
            ? 'Nothing can start yet'
            : 'Nothing waits',
      tone: queued > 0 ? 'queue' : 'quiet',
      to: 'queue',
    },
    {
      key: 'done',
      word: 'Finished today',
      n: said ? finished : null,
      said:
        finished === 0
          ? said
            ? 'Nothing yet'
            : 'Not known'
          : `Last: ${lastFinished(view.hosts, now)}`,
      tone: finished > 0 ? 'done' : 'quiet',
      to: 'done',
    },
    checkTile(view.hosts, stands),
    {
      key: 'review',
      word: 'Open for review',
      n: of('review').length,
      said:
        of('review').length === 0
          ? 'None open'
          : of('review')
              .map((row) => row.name)
              .slice(0, 2)
              .join(', '),
      tone: of('review').length > 0 ? 'review' : 'quiet',
      to: 'now',
    },
    {
      key: 'docs',
      word: 'To decide',
      n: docs,
      said:
        docs === 0
          ? 'No documents wait'
          : docs === 1
            ? '1 document waits for you'
            : `${docs} documents wait for you`,
      tone: docs > 0 ? 'need' : 'quiet',
      to: 'now',
    },
  ]
}

/**
 * The tiles worth a tile — a count above nothing, or a state to look at — and
 * the rest as one quiet line, so a quiet project is a line rather than seven
 * noughts that each repeat a section below.
 */
export function glanceSplit(tiles) {
  const loud = tiles.filter((one) => one.tone !== 'quiet')
  const rest = tiles
    .filter((one) => one.tone === 'quiet')
    .map(
      (one) =>
        `${one.word}: ${(one.shown ?? (one.n === null ? '—' : String(one.n))).toLowerCase()}`,
    )
  return { tiles: loud, rest: rest.join(' · ') }
}

const STAND_TONES = { fail: 'fail', pass: 'pass', work: 'work', idle: 'quiet' }

/**
 * The checks' tile: how the list of them under it stands (`standSaid`, each
 * machine's), so the two never disagree — red on one machine is red. Before
 * that list is read, what the runs on record say, and that it is the record.
 */
function checkTile(hosts, stands) {
  const read = stands.filter((one) => one !== null && one !== undefined)
  const tile = { key: 'checks', word: 'Checks', n: null, to: 'checks' }
  if (read.length > 0) {
    const worst =
      read.find((one) => one.group === 'fail') ??
      read.find((one) => one.group === 'work') ??
      read.find((one) => one.group === 'idle') ??
      read[0]
    const said = worst.said.replace(/\.$/, '')
    return { ...tile, shown: worst.word, said, tone: STAND_TONES[worst.group] ?? 'quiet' }
  }
  const records = hosts.map((one) => one.checks)
  const red = records.find((one) => one.bad)
  if (red !== undefined) {
    return {
      ...tile,
      shown: 'Red',
      said: `${red.said.replace(/^Red: /, '')}, as last run`,
      tone: 'fail',
    }
  }
  return { ...tile, shown: '—', said: 'Reading…', tone: 'quiet' }
}

/** The newest of what finished today on any machine, with when. */
function lastFinished(hosts, now) {
  const all = hosts.flatMap((one) => one.finished)
  const top = all.reduce((best, one) => (best === null || one.at > best.at ? one : best), null)
  return top === null ? '' : `${top.name}, ${momentSaid(top.at, now)}`
}

/** The groups of a project's own work, in order; what is over or put away opens on a press. */
const WORK = [
  { key: 'need', word: 'Needs you' },
  { key: 'fail', word: 'Failed' },
  { key: 'review', word: 'Open for review' },
  { key: 'work', word: 'Working' },
  { key: 'idle', word: 'Idle' },
]

/** One project, whole: its own work on every machine, then each machine's half. */
export function projectView(store, rows, name, place, now) {
  const mine = rows
    .filter((row) => row.project === name && inFilter({ ...place, projects: [] }, row))
    .sort(sorted)
  const hosts = hostsOf(store, { ...place, projects: [name] })
  const over = mine.filter((row) => row.group === 'done' || row.group === 'off')
  const away = mine.filter((row) => row.group === 'away')
  return {
    name,
    rows: mine,
    here: hosts.length > 0,
    sections: [
      ...WORK.map((group) => ({
        key: `w:${group.key}`,
        word: group.word,
        open: true,
        project: true,
        rows: mine.filter((row) => row.group === group.key),
      })),
      {
        key: 'w:away',
        word: 'On machines that are not answering',
        open: false,
        project: true,
        rows: away,
      },
    ].filter((section) => section.rows.length > 0),
    over: [
      {
        key: 'w:over',
        word: 'Finished, stopped or set aside',
        open: false,
        project: true,
        rows: over,
      },
    ].filter((section) => section.rows.length > 0),
    quiet: !mine.some((row) => row.group === 'need' || row.group === 'work'),
    hosts: hosts.map((host) => ({
      key: host.key,
      host,
      facts: factsFor(host, rows, now),
      queue: queueView(host, rows, now),
      clocks: clocksOf(host, now),
      checks: checksOf(host, now),
      finished: finishedOf(host, rows, now),
    })),
  }
}

/** The Projects list: what needs a person first, then by name. */
export function projectsView(store, rows, place, now) {
  const held = new Map()
  for (const host of hostsOf(store, place)) {
    const list = held.get(host.project) ?? []
    list.push(host)
    held.set(host.project, list)
  }
  return [...held]
    .map(([name, hosts]) => {
      const mine = rows.filter((row) => row.project === name && inFilter(place, row))
      const views = hosts.filter((host) => host.up).map((host) => queueView(host, rows, now))
      const of = (group) => mine.filter((row) => row.group === group).length
      const sum = (pick) => views.reduce((n, view) => n + view[pick].length, 0)
      const red = hosts.filter((host) => checksOf(host, now).bad)
      const today = hosts.map((host) => host.desk?.today ?? null)
      const need = of('need')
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
        where: joined(hosts.map((host) => machineNamed(host.machine))),
        red: red.length > 0 ? checksOf(red[0], now).said : '',
        said: [
          said === '' ? 'Nobody is working and nothing is queued' : said,
          // Two machines' bills are two figures, so more than one is each said with its own.
          ...hosts.map((host, at) =>
            today[at] === null || costSaid(today[at]) === NO_COST
              ? ''
              : costSaid(
                  today[at],
                  ` today${hosts.length > 1 ? ` on ${machineNamed(host.machine)}` : ''}`,
                ),
          ),
        ]
          .filter((one) => one !== '')
          .join('. '),
      }
    })
    .sort((a, b) => b.need - a.need || byText(a.name, b.name))
}
