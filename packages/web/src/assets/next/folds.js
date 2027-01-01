// What the Desk draws, worked out from what the stream sent: one row for every
// agent, queued task and request on the machine this page talks to, and the
// groups they go in.
//
// **Nothing here decides what state work is in.** The window did (`markOf`), and
// its answer is on the row; this puts each answer in a group and in words. And
// nothing here touches the page or reads a clock, so a test holds all of it
// (`test/desk-folds.test.ts`), the time it takes included.

import { shortClockOf, signInLabel } from '../figures.js'
import { queueSaid } from '../glyphs.js'
import { byText, intakeWaiting, projectsOf, queueIn, rowsOf } from '../store.js'
import { docIdOf, inFilter } from './place.js'
import { agentDoing, capital, docWants } from './words.js'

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
  parked: 'set aside',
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

/** A row's mark, which can differ from the section it is filed in. */
export function rowMark(row) {
  const task = row.task ?? row.agent
  if (
    (row.group === 'queue' || row.group === 'off') &&
    (task?.mark === 'parked' || row.agent?.parked === true || row.queued?.state?.kind === 'paused')
  )
    return 'parked'
  return row.group === 'work' && task?.stalled === true ? 'stall' : row.group
}

/** The last part of a task's id, which is what a person calls it. */
export const nameOf = (id) => id.slice(id.indexOf('/') + 1)

/** What a person reads for a task: its title, or its id's name made into words, never the id itself. */
export function titleOf(row, id = row.id) {
  const said = row?.task?.title?.words
  // A task nobody titled may be called by its own name there.
  if (said && said !== nameOf(id)) return said
  const words = nameOf(id).replace(/[-_]+/g, ' ').trim()
  return words === '' ? id : words[0].toUpperCase() + words.slice(1)
}

/**
 * Running agents across every open project: the sum of `tade/1`'s
 * `glance.projects[].working`, before the task page's budget can cut any rows.
 * Null where a project cannot say, never a nought drawn as an answer.
 */
export function runningAgentCount(projects) {
  let total = 0
  for (const project of projects) {
    const working = project.counts?.working
    if (typeof working !== 'number') return null
    total += working
  }
  return total
}

/** Every row, unfiltered and unsorted. */
export function everyRow(store) {
  const rows = []
  const queue = new Map(queueIn(store, null).map((row) => [row.task, row]))
  // A project the machine has open: only there is its queue drawn, and counted.
  const open = new Set(projectsOf(store).map((project) => project.name))
  const docs = projectsOf(store).flatMap((project) =>
    (project.desk?.documents?.waiting ?? []).map(docRow),
  )
  rows.push(...docs)
  for (const task of rowsOf(store, 'tasks')) {
    const queued = queue.get(task.id) ?? null
    queue.delete(task.id)
    const group = groupOf(task, queued)
    rows.push({
      kind: 'task',
      key: keyOf(task.id),
      id: task.id,
      linked: null,
      project: task.project,
      hosted: open.has(task.project),
      // Its title where it has one, as the window's `shownName` draws it: never the slug over it.
      name: task.title?.words || task.name || nameOf(task.id),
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
      key: keyOf(queued.task),
      id: queued.task,
      project: queued.project,
      hosted: open.has(queued.project),
      name: nameOf(queued.task),
      group: 'queue',
      task: null,
      queued,
      at: null,
      what: capital(queueSaid(queued.state, shortClockOf)),
    })
  }
  for (const asked of intakeWaiting(store)) {
    rows.push({
      kind: 'ask',
      key: keyOf(`ask:${asked.item}`),
      id: `ask:${asked.item}`,
      project: asked.project,
      name: asked.title?.words ?? asked.externalId,
      group: 'need',
      task: null,
      queued: null,
      asked,
      at: timeOf(asked.at),
      what: `Request: ${asked.because}`,
    })
  }
  return rows
}

/** One document as a row, as an agent is one: the address opens it by its id. */
export function docRow(doc) {
  const id = docIdOf(doc.task, doc.name)
  return {
    kind: 'doc',
    key: keyOf(id),
    id,
    project: doc.task.slice(0, doc.task.indexOf('/')),
    name: doc.name,
    group: 'need',
    task: null,
    queued: null,
    doc,
    at: timeOf(doc.at),
    what: docWants(doc, nameOf(doc.task)),
  }
}

const timeOf = (at) => {
  const was = typeof at === 'string' ? Date.parse(at) : Number.NaN
  return Number.isNaN(was) ? null : was
}

/**
 * A row's key: its id, after the mark a machine's name once went before. Kept,
 * so what this browser kept under a row's key (`unsent.js`) is found again.
 */
export const keyOf = (id) => `\u001f${id}`

/** When a row last changed, or null where nothing says. */
export function sinceOf(task) {
  return timeOf(task?.since) ?? timeOf(task?.movedAt) ?? timeOf(task?.createdAt)
}

const RANK = new Map(GROUPS.map((group, at) => [group.key, at]))
/** Where the oldest comes first: what has waited longest is what to look at first. */
const OLDEST_FIRST = new Set(['need', 'fail', 'review'])

/** What order rows go in: what needs you first, then by group. */
export function sorted(a, b) {
  const rank = RANK.get(a.group) - RANK.get(b.group)
  if (rank !== 0) return rank
  if (a.group === 'queue') return queueOrder(a) - queueOrder(b) || byText(a.key, b.key)
  const oldest = OLDEST_FIRST.has(a.group)
  const none = oldest ? Infinity : -Infinity
  const by = (a.at ?? none) - (b.at ?? none)
  return (oldest ? by : -by) || byText(a.key, b.key)
}

const KIND_ORDER = ['ready', 'scheduled', 'waiting', 'held', 'paused']
const queueOrder = (row) => {
  const at = KIND_ORDER.indexOf(row.queued?.state?.kind)
  const order = row.queued?.order ?? 9_999
  return (at === -1 ? KIND_ORDER.length : at) * 100_000 + order
}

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
    // Of no project: Tade's, as the window names it (`waitingName`).
    word: name || 'Tade',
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
  return rows.filter((row) => row.queued !== null && row.hosted === true && inFilter(place, row))
    .length
}

/** How many documents nobody has decided about. */
export function docsIn(rows, place) {
  return rows.filter((row) => row.kind === 'doc' && inFilter(place, row)).length
}

const none = () => ({ need: 0, work: 0, queue: 0, rows: 0 })

/** Every project anybody has open or has work in, with what needs you and what is working in it. */
export function projectsIn(store, rows) {
  const counts = new Map()
  for (const row of projectsOf(store)) counts.set(row.name, none())
  for (const row of rows) {
    if (!counts.has(row.project)) counts.set(row.project, none())
    const held = counts.get(row.project)
    held.rows += 1
    if (row.group === 'need') held.need += 1
    if (row.group === 'work') held.work += 1
    if (row.group === 'queue') held.queue += 1
  }
  // The window's own order of its tabs (`projectsOf`), then any project only rows name, by name.
  const placed = projectsOf(store).map((row) => row.name)
  const at = (name) => (placed.includes(name) ? placed.indexOf(name) : placed.length)
  return [...counts]
    .map(([name, held]) => ({ name, ...held }))
    .sort((a, b) => at(a.name) - at(b.name) || byText(a.name, b.name))
}

/** The machine answering this page, with how it is in a few words. */
export function machinesIn(rows, live) {
  const of = (group) => rows.filter((row) => row.group === group).length
  return [
    {
      name: 'This machine',
      up: live,
      said: live ? 'up' : 'not answering',
      need: of('need'),
      work: of('work'),
      queue: of('queue'),
    },
  ]
}

/** Where a plan window stops being ordinary, and where it is tight: `@tade/core`'s `PLAN_WARM`/`PLAN_TIGHT` (`desk-design.test.ts`). */
export const PLAN_WARM = 75
export const PLAN_TIGHT = 90

/** A share used, as the window's tone says it: done (fine), need (warm), fail (tight). */
export const pressureOf = (used) =>
  used >= PLAN_TIGHT ? 'fail' : used >= PLAN_WARM ? 'need' : 'done'

/**
 * The limits: one entry for each sign-in there is, whatever it is recorded as
 * paying by, with the newest answer about it. Two names for one subscription
 * are one entry under both. One that could not say is said so.
 */
export function limitsOf(store) {
  const newest = new Map()
  const plans = rowsOf(store, 'plans')
  for (const row of plans) {
    const key = row.identity ?? row.id
    const held = newest.get(key)
    const names = new Set([...(held?.names ?? []), signInLabel(row, plans)])
    const older = held !== undefined && (timeOf(held.row.at) ?? 0) >= (timeOf(row.at) ?? 0)
    newest.set(key, { key, row: older ? held.row : row, names })
  }
  return [...newest.values()]
    .map((one) => ({ ...one, name: [...one.names].sort(byText).join(', ') }))
    .sort((a, b) => byText(a.name, b.name) || byText(a.key, b.key))
    .map(({ key, row, name }) => {
      // `?? []`: a page reloaded ahead of a machine that has not restarted yet.
      const reset = (row.reset ?? []).map((one) => ({
        label: one.label,
        at: timeOf(one.resetAt),
      }))
      return {
        key,
        name,
        why:
          row.windows.length > 0 || reset.length > 0
            ? null
            : (row.cannotTell ?? 'its limits were not read yet'),
        // Never a reason to leave it out: only whether limits are still to come.
        pays: row.pays,
        // Read back out of the journal: each share is at least what was used then.
        remembered: row.remembered === true,
        at: timeOf(row.at),
        windows: row.windows.map((one) => ({
          label: one.label,
          used: Math.max(0, Math.round(one.used)),
          resetsAt: timeOf(one.resetsAt),
        })),
        // Started over since the reading: said as reset, never as the share it had.
        reset,
      }
    })
}

/** A share as a plan limit says it: `≥` where it is remembered, because at least that much is used. */
export const shareSaid = (limit, used) => `${limit.remembered ? '≥' : ''}${used}%`

/** The row a place has open, or null where nothing of that name is here. */
export function openedIn(rows, place) {
  if (place.task === null) return null
  const key = keyOf(place.task)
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
