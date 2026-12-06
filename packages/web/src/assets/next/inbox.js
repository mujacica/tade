// The Inbox: what waits on the person, and nothing else, in the order it is
// answered — what an agent asks, documents to decide, proposals and requests,
// red checks on live work, agents that failed or went quiet — with what is
// merely running folded at the foot. Working, idle and queued work is drawn in
// each project and each machine; here it would bury what needs you.
//
// **Rows never move under a finger.** Within a group a row keeps the place it
// was first drawn in (`seenIn`): what was there at the first paint is oldest
// first, and anything that arrives later goes at the foot of its group and is
// counted as new, rather than pushing what is under the thumb down a row.
//
// Pure: rows in, sections out (`test/desk-inbox.test.ts`). The rows are
// `folds.js`'s, and so is every answer about what state work is in.

import { inFilter } from './place.js'
import { laneAsked } from './words.js'

/** The groups, in the order they are answered. Only `running` is not counted. */
export const INBOX = [
  { key: 'asks', word: 'Asks you', open: true },
  { key: 'decide', word: 'Documents to decide', open: true },
  { key: 'proposed', word: 'Proposals and requests', open: true },
  { key: 'red', word: 'Red checks', open: true },
  { key: 'stuck', word: 'Failed or stuck', open: true },
  { key: 'running', word: 'Running', open: false },
]

/** How long a row that came after the first paint is drawn as new. */
export const NEW_MS = 120_000

/** Live work whose checks went red is the person's to look at. */
const LIVE = new Set(['work', 'idle', 'review'])

/** The group a row goes in, or null where it is not the Inbox's at all. */
export function inboxGroupOf(row) {
  // A machine that is not answering is said on its own overview, frozen.
  if (row.up === false) return null
  if (row.kind === 'doc') return 'decide'
  if (row.kind === 'ask' || row.kind === 'review') return 'proposed'
  // Work another machine was asked to start (`asked-rows.js`): on its way to running.
  if (row.kind === 'asked') return 'running'
  if (row.kind !== 'task') return null
  if (row.group === 'need') return 'asks'
  if (row.group === 'fail') return 'stuck'
  if (row.group === 'work' && row.task?.stalled === true) return 'stuck'
  if (LIVE.has(row.group) && row.task?.checks?.state === 'fail') return 'red'
  if (row.group === 'work' || row.group === 'idle') return 'running'
  return null
}

/** What a row is known by in the order: a row moving group arrives in the new one. */
const seenKey = (group, row) => `${group}\u001f${row.key}`

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const oldestFirst = (a, b) =>
  (a.at ?? Number.POSITIVE_INFINITY) - (b.at ?? Number.POSITIVE_INFINITY) || byText(a.key, b.key)

/**
 * Write down where each row is first drawn: `seen` is the page's own map, kept
 * across paints. The first time, everything is old; after it, a row is new.
 */
export function seenIn(seen, rows, now) {
  const first = seen.size === 0
  const fresh = []
  for (const row of rows) {
    const group = inboxGroupOf(row)
    if (group === null) continue
    const key = seenKey(group, row)
    if (!seen.has(key)) fresh.push({ key, row })
  }
  fresh.sort((a, b) => oldestFirst(a.row, b.row))
  for (const one of fresh) seen.set(one.key, { n: seen.size, at: first ? null : now })
  return seen
}

/**
 * The Inbox's sections inside the filter: each group with its rows in the order
 * they were first drawn, `fresh` how many of them are new. By project, each
 * project is a section with its rows in the same order, what is running last.
 */
export function inboxOf(rows, place, seen, now) {
  const held = []
  for (const row of rows) {
    if (!inFilter(place, row)) continue
    const group = inboxGroupOf(row)
    if (group === null) continue
    const was = seen.get(seenKey(group, row))
    const fresh = was?.at !== null && was?.at !== undefined && now - was.at < NEW_MS
    held.push({ ...row, inbox: group, n: was?.n ?? Number.MAX_SAFE_INTEGER, fresh })
  }
  held.sort((a, b) => a.n - b.n || byText(a.key, b.key))
  if (place.byProject) {
    const rank = new Map(INBOX.map((group, at) => [group.key, at]))
    const names = [...new Set(held.map((row) => row.project))].sort(byText)
    return names.map((name) => {
      const mine = held
        .filter((row) => row.project === name)
        .sort((a, b) => rank.get(a.inbox) - rank.get(b.inbox) || a.n - b.n)
      return {
        key: `p:${name}`,
        word: name,
        open: true,
        project: true,
        rows: mine.filter((row) => row.inbox !== 'running'),
        rest: mine.filter((row) => row.inbox === 'running'),
        fresh: mine.filter((row) => row.fresh && row.inbox !== 'running').length,
      }
    })
  }
  return INBOX.map((group) => {
    const mine = held.filter((row) => row.inbox === group.key)
    return {
      key: group.key,
      word: group.word,
      open: group.open,
      rows: mine,
      fresh: group.key === 'running' ? 0 : mine.filter((row) => row.fresh).length,
    }
  }).filter((section) => section.rows.length > 0)
}

/** How many rows wait on the person: the badge, the tab's title and the sidebar's count. */
export function needCount(rows, place = null) {
  return rows.filter((row) => {
    const group = inboxGroupOf(row)
    return group !== null && group !== 'running' && (place === null || inFilter(place, row))
  }).length
}

/**
 * The longest command a row may allow: short enough that the row shows it whole
 * in a few lines at a phone's width. A longer one is a line of its row, cut,
 * and is reviewed where all of it is.
 */
export const ROW_COMMAND = 80

/**
 * The one press a row offers beside it, by what answers it: `allow` a command
 * the row shows whole, `answer` a question (its box, in its pane), `permission`
 * a yes/no only its lane can take (handed to Tade), `decide` a document, and
 * `open` for the rest, whose answer is reading it.
 */
export function rowPressOf(row, now = null) {
  const group = row.inbox ?? inboxGroupOf(row)
  // Its harness gave up waiting: nothing is up to press any more, only to look at.
  if (now !== null && deadlineOf(row, now)?.lapsed === true) return { kind: 'open', word: 'Look' }
  if (group === 'decide') return { kind: 'decide', word: 'Decide' }
  if (group === 'proposed') return { kind: 'open', word: row.kind === 'review' ? 'Review' : 'Look' }
  if (group === 'stuck') return { kind: 'open', word: 'Look' }
  if (group === 'red') return { kind: 'checks', word: 'Checks' }
  if (group !== 'asks') return null
  const approval = row.task?.approval ?? null
  if (approval !== null) {
    const line = (approval.command?.text ?? '').replace(/\s+/g, ' ').trim()
    return line !== '' && line.length <= ROW_COMMAND
      ? { kind: 'allow', word: 'Allow' }
      : { kind: 'open', word: 'Review' }
  }
  // A harness's own yes/no this machine can answer in its lane (`inLane`, the `reply` verb).
  const up = row.task?.inLane ?? null
  if (up !== null && up.kind === 'permission') {
    const line = (up.says ?? '').replace(/\s+/g, ' ').trim()
    return line !== '' && line.length <= ROW_COMMAND
      ? { kind: 'reply', word: 'Allow', asked: up.id, picks: [[0]] }
      : { kind: 'open', word: 'Review' }
  }
  const lane = laneAsked(row.task)
  if (up === null && lane !== null && !lane.form)
    return { kind: 'permission', word: 'Ask Tade', what: lane.what }
  return { kind: 'answer', word: 'Answer' }
}

/**
 * How long is left to answer what is up in a row's lane before its harness
 * gives up by itself (`inLane.waits`, which the harness declares), or null
 * where it waits as long as it takes or did not say.
 */
export function deadlineOf(row, now) {
  const up = row.task?.inLane ?? null
  if (up === null || typeof up.waits !== 'number' || typeof up.since !== 'number') return null
  const left = up.since + up.waits - now
  return { left: Math.max(0, left), waits: up.waits, lapsed: left <= 0 }
}

/** The deadline in words: `Answer within 2 min · 1:42 left`, then that it gave up. */
export function deadlineSaid(deadline) {
  if (deadline === null) return ''
  if (deadline.lapsed) return 'It gave up waiting'
  const within =
    deadline.waits >= 60_000
      ? `${Math.round(deadline.waits / 60_000)} min`
      : `${Math.round(deadline.waits / 1_000)} s`
  const seconds = Math.ceil(deadline.left / 1_000)
  const left = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return `Answer within ${within} · ${left} left`
}

/** What the empty Inbox says: nothing waits, as of when the machine last said so. */
export function emptySaid(filtered, at) {
  const when = at === '' ? '' : ` · as of ${at}`
  return filtered ? `Nothing needs you inside this filter${when}` : `Nothing needs you${when}`
}
