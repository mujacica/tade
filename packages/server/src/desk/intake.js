// The server desk's Intake, sorted out of what `GET /v1/intake` answers
// (`desk-intake.ts`): every request in the group a person reads it in, the
// source chips that filter it, and the Inbox's share of it — the requests
// waiting on a person, each in place of the parked task it made.
//
// **Nothing here derives a state.** Each row carries core's own answer
// (`inboxStateOf`: one of seven), the sentence that goes with it, and the
// server's checks; this only puts the rows in the four groups the spike draws
// and counts what a filter leaves out, so nothing hides.
//
// Pure: no DOM, no clock, no import (`test/desk-intake.test.ts`).

/** The groups of Intake's Requests, in the order they are answered. */
export const INTAKE_GROUPS = [
  { key: 'waiting', word: 'Waiting on a person' },
  { key: 'refused', word: 'Refused' },
  { key: 'working', word: 'Working' },
  { key: 'finished', word: 'Finished' },
]

/** The states a person at the server answers: core's `WAITING_STATES`. */
export const WAITING = ['proposed', 'held', 'failure']

/** What each state is called on a pill, and its tone. */
export const STATE_LOOK = {
  noticed: ['noticed', 'idle'],
  proposed: ['waiting for you', 'need'],
  accepted: ['queued', 'work'],
  started: ['working', 'work'],
  held: ['held', 'need'],
  refused: ['refused', 'fail'],
  failure: ['given up', 'fail'],
}

/** Every piece of work it made is finished. */
const finished = (row) => row.work.length > 0 && row.work.every((one) => one.finished)

/** The group one request goes in. */
export function groupOf(row) {
  if (WAITING.includes(row.state)) return 'waiting'
  if (row.state === 'refused') return 'refused'
  if (row.state === 'started' && finished(row)) return 'finished'
  return 'working'
}

/** The sources there are rows from, with how many each, in the order first seen. */
export function sourceChips(rows) {
  const counts = new Map()
  for (const row of rows) {
    const known = counts.get(row.source)
    counts.set(row.source, { source: row.source, title: row.title, n: (known?.n ?? 0) + 1 })
  }
  return [...counts.values()]
}

/**
 * Intake's sections inside the source filter (`only`: a source, or null for
 * all), newest first in each, and how many rows the filter left out.
 */
export function intakeOf(rows, only = null) {
  const inside = (rows ?? []).filter((row) => only === null || row.source === only)
  const sorted = [...inside].sort((a, b) => b.at - a.at)
  return {
    sections: INTAKE_GROUPS.map((group) => ({
      ...group,
      rows: sorted.filter((row) => groupOf(row) === group.key),
    })).filter((section) => section.rows.length > 0),
    waiting: sorted.filter((row) => groupOf(row) === 'waiting').length,
    outside: (rows ?? []).length - inside.length,
  }
}

/** The requests waiting on a person, for the Inbox: newest first. */
export const waitingRequests = (rows) =>
  (rows ?? []).filter((row) => WAITING.includes(row.state)).sort((a, b) => b.at - a.at)

/** What an act is called on its button. */
export const ACT_WORDS = {
  start: 'Approve and start',
  approve: 'Approve into the queue',
  retry: 'Try it again',
  refuse: 'Refuse…',
}

/** The acts to offer, in the order the spike draws them, each with why not where it cannot be done. */
export function actsOf(row) {
  const by = new Map(row.acts.map((one) => [one.act, one.off]))
  return ['start', 'approve', 'retry', 'refuse']
    .filter((act) => by.has(act))
    .map((act) => ({ act, off: by.get(act), word: ACT_WORDS[act] }))
}

/** The line under a request's title: who, where, and where it stands. */
export function requestLine(row) {
  return [
    row.requester ? `@${row.requester}` : null,
    row.project,
    row.state === 'refused' || row.state === 'held' || row.state === 'failure'
      ? row.because
      : STATE_LOOK[row.state]?.[0],
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * What a request is called: the title its source gave it where a watch wrote
 * one down (outside text, set as text), and its id where none did.
 */
export const requestName = (row) => row.name || row.externalId

/** Where it is from, beside its name: the source, and its id where the name is a title. */
export const requestFrom = (row) => (row.name ? `${row.title} ${row.externalId}` : row.title)

/** What the request was made into: its template, or one task, and its tasks by name. */
export function startsAs(row) {
  const made = row.template ? `template ${row.template.name}@${row.template.version}` : 'one task'
  const tasks = row.work.map((one) => one.task.slice(one.task.indexOf('/') + 1))
  return tasks.length > 0 ? `${made}: ${tasks.join(', ')}` : made
}

/** A check's mark: passed, refused, or not asked — never drawn as passed. */
export const checkMark = (check) =>
  check.ok === true ? ['✓', 'done'] : check.ok === false ? ['✗', 'fail'] : ['–', 'idle']
