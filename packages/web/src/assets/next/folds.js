// What the Desk draws, worked out from what the stream sent: one row for every
// agent, queued task and request on every machine, and the groups they go in.
//
// **Nothing here decides what state work is in.** The window did (`markOf`), and
// its answer is on the row; this puts each answer in a group and in words. And
// nothing here touches the page or reads a clock, so a test holds all of it
// (`test/desk-folds.test.ts`), the time it takes included.

import { shortClockOf, signInLabel } from '../figures.js'
import { queueSaid } from '../glyphs.js'
import { machineShort, machinesOf, storesDrawn } from '../machines.js'
import { intakeWaiting, projectsOf, queuedHere, rowsOf } from '../store.js'
import { docIdOf, inFilter } from './place.js'
import { agentDoing, docWants } from './words.js'

/**
 * The groups of the For you list, in order. `open` is whether one starts open:
 * what is over or was put away starts as one line with its count, and opens.
 */
export const GROUPS = [
  { key: 'need', word: 'Needs you', open: true },
  { key: 'fail', word: 'Failed', open: true },
  { key: 'review', word: 'Open for review', open: true },
  { key: 'work', word: 'Working', open: true },
  { key: 'idle', word: 'Idle', open: true },
  { key: 'queue', word: 'Next in the queue', open: true },
  { key: 'done', word: 'Finished', open: false },
  { key: 'off', word: 'Stopped or set aside', open: false },
  { key: 'away', word: 'On machines that are not answering', open: false },
]

/** What each group's mark is called: a shape is never the only statement of a state. */
export const MARK_WORDS = {
  need: 'needs you',
  fail: 'failed',
  review: 'open for review',
  work: 'working',
  idle: 'idle',
  queue: 'waiting in the queue',
  done: 'finished',
  off: 'not running',
  away: 'its machine is not answering',
  asked: 'asked to start',
  stall: 'quiet for a while',
  pass: 'passed',
}

const MARK_GROUPS = {
  'needs-you': 'need',
  failed: 'fail',
  working: 'work',
  idle: 'idle',
  done: 'done',
  stopped: 'off',
  parked: 'off',
}

/** The group one task goes in. `queued` is its row in the queue, where it has one. */
export function groupOf(task, queued = null) {
  const said = MARK_GROUPS[task?.mark] ?? 'off'
  if (said === 'need' || said === 'fail') return said
  // Work the queue holds and nobody has started: the queue's, not a stopped agent.
  if (queued !== null && said === 'off') return 'queue'
  if (task?.state === 'queued' && said === 'off' && task?.parked !== true) return 'queue'
  if (said === 'done' && (task?.review?.state === 'open' || task?.review?.state === 'draft')) {
    return 'review'
  }
  return said
}

/** The last part of a task's id, which is what a person calls it. */
export const nameOf = (id) => id.slice(id.indexOf('/') + 1)

/** Every row on every machine, unfiltered and unsorted. */
export function everyRow(store) {
  const rows = []
  // One that is linked both ways is held by the way that may be answered.
  const ways = machinesOf(store).sort((a, b) => (a.way === 'to') - (b.way === 'to'))
  const linked = new Map(ways.map((one) => [one.name, one]))
  for (const one of storesDrawn(store, null)) {
    const queue = new Map(queuedHere(one.store).map((row) => [row.task, row]))
    // A project that machine has open: only there is its queue drawn, and counted.
    const open = new Set(projectsOf(one.store).map((project) => project.name))
    const docs = projectsOf(one.store).flatMap((project) =>
      (project.desk?.documents?.waiting ?? []).map((doc) => docRow(one.machine, doc, one.up)),
    )
    rows.push(...docs)
    for (const task of rowsOf(one.store, 'tasks')) {
      const queued = queue.get(task.id) ?? null
      queue.delete(task.id)
      const group = one.up ? groupOf(task, queued) : 'away'
      rows.push({
        kind: 'task',
        key: keyOf(one.machine, task.id),
        id: task.id,
        machine: one.machine,
        // How this machine holds that one, and whether this page may answer there.
        linked: linked.get(one.machine) ?? null,
        up: one.up,
        project: task.project,
        hosted: open.has(task.project),
        name: task.name ?? nameOf(task.id),
        group,
        task,
        queued,
        at: sinceOf(task),
        what: agentDoing(task, queued, group),
        // What it wrote that nobody has decided about.
        docs: docs.filter((each) => each.doc.task === task.id),
      })
    }
    // Queued work whose task is not on this device: still in the queue, and said.
    for (const queued of queue.values()) {
      rows.push({
        kind: 'queue',
        key: keyOf(one.machine, queued.task),
        id: queued.task,
        machine: one.machine,
        up: one.up,
        project: queued.project,
        hosted: open.has(queued.project),
        name: nameOf(queued.task),
        group: one.up ? 'queue' : 'away',
        task: null,
        queued,
        at: null,
        what: capital(queueSaid(queued.state, shortClockOf)),
      })
    }
    for (const asked of intakeWaiting(one.store)) {
      rows.push({
        kind: 'ask',
        key: keyOf(one.machine, `ask:${asked.item}`),
        id: `ask:${asked.item}`,
        machine: one.machine,
        up: one.up,
        project: asked.project,
        name: asked.title?.words ?? asked.externalId,
        group: one.up ? 'need' : 'away',
        task: null,
        queued: null,
        asked,
        at: timeOf(asked.at),
        what: `Request: ${asked.because}`,
      })
    }
  }
  return rows
}

/** One document as a row, as an agent is one: the address opens it by its id. */
export function docRow(machine, doc, up) {
  const id = docIdOf(doc.task, doc.name)
  return {
    kind: 'doc',
    key: keyOf(machine, id),
    id,
    machine,
    up,
    project: doc.task.slice(0, doc.task.indexOf('/')),
    name: doc.name,
    group: up ? 'need' : 'away',
    task: null,
    queued: null,
    doc,
    at: timeOf(doc.at),
    what: docWants(doc, nameOf(doc.task)),
  }
}

/** A row's key: its machine and its id, with a mark between that neither can hold. */
export const keyOf = (machine, id) => `${machine}\u001f${id}`

const timeOf = (at) => {
  const was = typeof at === 'string' ? Date.parse(at) : Number.NaN
  return Number.isNaN(was) ? null : was
}

/** When a row last changed, or null where nothing says. */
export function sinceOf(task) {
  return timeOf(task?.since) ?? timeOf(task?.movedAt) ?? timeOf(task?.createdAt)
}

const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))

const RANK = new Map(GROUPS.map((group, at) => [group.key, at]))
/** Where the oldest comes first: what has waited longest is what to look at first. */
const OLDEST_FIRST = new Set(['need', 'fail', 'review'])

/** What order rows go in: what needs you first, then by group. */
export function sorted(a, b) {
  const rank = RANK.get(a.group) - RANK.get(b.group)
  if (rank !== 0) return rank
  if (a.group === 'queue') return queueOrder(a) - queueOrder(b) || byText(a.key, b.key)
  const oldest = OLDEST_FIRST.has(a.group)
  const none = oldest ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY
  const by = (a.at ?? none) - (b.at ?? none)
  return (oldest ? by : -by) || byText(a.key, b.key)
}

const KIND_ORDER = ['ready', 'scheduled', 'waiting', 'held', 'paused', 'there']
const queueOrder = (row) => {
  const at = KIND_ORDER.indexOf(row.queued?.state?.kind)
  const order = row.queued?.order ?? 9_999
  return (at === -1 ? KIND_ORDER.length : at) * 100_000 + order
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The For you list: the rows inside the filter, in sections.
 *
 * By state, each section is a group; by project, each is a project with its
 * rows in the same order, so what needs you is still first in it.
 */
export function sectionsOf(rows, place) {
  const held = rows.filter((row) => inFilter(place, row)).sort(sorted)
  if (!place.byProject) {
    return GROUPS.map((group) => ({
      key: group.key,
      word: group.word,
      open: group.open,
      rows: held.filter((row) => row.group === group.key),
    })).filter((section) => section.rows.length > 0)
  }
  const needs = (name) => held.filter((row) => row.project === name && row.group === 'need').length
  const names = [...new Set(held.map((row) => row.project))]
    .map((name) => ({ name, need: needs(name) }))
    .sort((a, b) => b.need - a.need || byText(a.name, b.name))
    .map((one) => one.name)
  return names.map((name) => ({
    key: `p:${name}`,
    word: name,
    open: true,
    project: true,
    rows: held.filter((row) => row.project === name && OPEN.has(row.group)),
    rest: held.filter((row) => row.project === name && !OPEN.has(row.group)),
  }))
}

const OPEN = new Set(GROUPS.filter((group) => group.open).map((group) => group.key))

/**
 * How many pieces of work wait in the queues, held and parked ones too: the
 * rows the Queue and each project's screen draw (`queuesOf`), and no others,
 * so the badge and the screen it opens never disagree.
 */
export function queuedIn(rows, place) {
  return rows.filter(
    (row) => row.queued !== null && row.up && row.hosted === true && inFilter(place, row),
  ).length
}

/** How many documents nobody has decided about, on machines that answer. */
export function docsIn(rows, place) {
  return rows.filter((row) => row.kind === 'doc' && row.up && inFilter(place, row)).length
}

/** How many rows of a group there are, in the filter or anywhere. */
export function countOf(rows, group, place = null) {
  return rows.filter((row) => row.group === group && (place === null || inFilter(place, row)))
    .length
}

const none = () => ({ need: 0, work: 0, queue: 0, rows: 0 })

/** Every project anybody has open or has work in, with what needs you and what is working in it. */
export function projectsIn(store, rows, machines = []) {
  const counts = new Map()
  for (const one of storesDrawn(store, null)) {
    if (machines.length > 0 && !machines.includes(one.machine)) continue
    for (const row of projectsOf(one.store)) counts.set(row.name, none())
  }
  for (const row of rows) {
    if (machines.length > 0 && !machines.includes(row.machine)) continue
    if (!counts.has(row.project)) counts.set(row.project, none())
    const held = counts.get(row.project)
    held.rows += 1
    if (row.group === 'need') held.need += 1
    if (row.group === 'work') held.work += 1
    if (row.group === 'queue') held.queue += 1
  }
  return [...counts]
    .map(([name, held]) => ({ name, ...held }))
    .sort((a, b) => byText(a.name, b.name))
}

/** Every machine: the one answering this page, then the others, each with how it is in a few words. */
export function machinesIn(store, rows, live) {
  const of = (machine) => ({
    need: rows.filter((row) => row.machine === machine && row.group === 'need').length,
    work: rows.filter((row) => row.machine === machine && row.group === 'work').length,
    queue: rows.filter((row) => row.machine === machine && row.group === 'queue').length,
  })
  return [
    { machine: '', name: 'This machine', up: live, said: live ? 'up' : 'not answering', ...of('') },
    ...machinesOf(store).map((row) => ({
      machine: row.name,
      name: row.name,
      up: row.state === 'up',
      said: machineShort(row),
      ...of(row.name),
    })),
  ]
}

/** Where a plan window stops being ordinary, and where it is tight: `@tade/core`'s `PLAN_WARM`/`PLAN_TIGHT` (`desk-design.test.ts`). */
export const PLAN_WARM = 75
export const PLAN_TIGHT = 90

/** A share used, as the window's tone says it: done (fine), need (warm), fail (tight). */
export const pressureOf = (used) =>
  used >= PLAN_TIGHT ? 'fail' : used >= PLAN_WARM ? 'need' : 'done'

/**
 * The plan limits: one entry for each sign-in, once however many machines use
 * it, with the newest answer about it. One that could not say is said so.
 */
export function limitsOf(store) {
  const newest = new Map()
  for (const one of storesDrawn(store, null)) {
    const plans = rowsOf(one.store, 'plans').filter((row) => row.pays === 'plan')
    for (const row of plans) {
      const key = row.identity ?? keyOf(one.machine, row.id)
      const held = newest.get(key)
      if (held !== undefined && (timeOf(held.row.at) ?? 0) >= (timeOf(row.at) ?? 0)) continue
      newest.set(key, { key, row, name: harnessNamed(signInLabel(row, plans)) })
    }
  }
  return [...newest.values()]
    .sort((a, b) => byText(a.name, b.name) || byText(a.key, b.key))
    .map(({ key, row, name }) => ({
      key,
      name,
      why: row.windows.length > 0 ? null : (row.cannotTell ?? 'its limits were not read yet'),
      windows: row.windows.map((one) => ({
        label: one.label,
        used: Math.max(0, Math.round(one.used)),
        resetsAt: timeOf(one.resetsAt),
      })),
    }))
}

const harnessNamed = (label) => label.replace(/^claude-code/, 'Claude').replace(/^codex/, 'Codex')

/** The row a place has open, or null where nothing of that name is here. */
export function openedIn(rows, place) {
  if (place.task === null) return null
  const key = keyOf(place.machine, place.task)
  return rows.find((row) => row.key === key) ?? null
}

/**
 * What a screen reader is told when what waits on you changes: which came, and
 * which went. Nothing the first time, because arriving is not a change.
 */
export function crossed(was, is) {
  if (was === null) return ''
  const names = (list) => list.map((one) => one.name).join(', ')
  const came = is.filter((one) => !was.some((held) => held.key === one.key))
  const went = was.filter((one) => !is.some((held) => held.key === one.key))
  const parts = []
  if (came.length > 0) parts.push(`Needs you: ${names(came)}`)
  if (went.length > 0) parts.push(`No longer needs you: ${names(went)}`)
  return parts.join('. ')
}
