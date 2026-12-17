// The server desk's Inbox and a project's screen, out of what the
// server's own Tade says (`glance` over `tade/1`, `@tade/protocol`'s
// `glance.ts`) and what somebody nobody linked asked (`/v1/proposals`).
//
// **Nothing here derives a state.** Each row carries the projection's own
// answers — `markOf`'s mark, `deriveState`'s reason, the queue's state — and
// this only puts them in the groups the approved Desk draws (`WEB-DESIGN.md`
// §4, the web Desk's `inbox.js`) and keeps a project filter: one or several
// projects, said in the address (`?p=a,b`), counting what it leaves out so
// nothing hides.
//
// **Held is not set aside.** In Tade's words `held` is work Tade stopped for
// trouble, and parked is work somebody set aside; both are in one group here,
// each with the queue's own words for which it is (`queueSaid`), never one word
// for the two.
//
// Pure: no DOM, no clock, no import (`test/desk-for-you.test.ts`).

/** The groups of the Inbox, in the order they are answered. */
export const FOR_YOU = [
  { key: 'asks', word: 'Asks you' },
  { key: 'requests', word: 'Requests from outside' },
  { key: 'proposed', word: 'Asked of you by others' },
  { key: 'stuck', word: 'Failed or stuck' },
  { key: 'held', word: 'Held or set aside' },
]

/** The views the address may name; anything else is the Inbox. */
export const VIEWS = [
  'inbox',
  'projects',
  'project',
  'tade',
  'agents',
  'history',
  'me',
  'settings',
  'setup',
  'intake',
  'grants',
  'people',
]

/**
 * The words an older address named a view by, before the views took Ledger's
 * names: a link kept from then opens the same view under its new one.
 */
export const RENAMED = { you: 'inbox', talk: 'tade', tasks: 'agents', devices: 'me' }

/** Where the page is, out of its address: the view, the projects it is filtered to, the project open. */
export function placeFrom(search) {
  const query = new URLSearchParams(search)
  const asked = query.get('v') ?? ''
  const named = Object.hasOwn(RENAMED, asked) ? RENAMED[asked] : asked
  const view = VIEWS.includes(named) ? named : 'inbox'
  const only = (query.get('p') ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one, at, all) => one !== '' && all.indexOf(one) === at)
  const project = query.get('name') || null
  // Which of Setup's screens is open (`setup-flow.js`'s `SCREENS`): a word, checked where it is drawn.
  const step =
    view === 'setup' && /^[a-z]{1,16}$/.test(query.get('s') ?? '') ? query.get('s') : null
  // The words a finished task's name is looked for by: the History's alone.
  const find = view === 'history' ? (query.get('q') ?? '').trim() : ''
  return {
    view: view === 'project' && project === null ? 'projects' : view,
    only,
    project,
    step,
    find,
  }
}

/** The address a place is at: the same place comes back from it (`placeFrom`). */
export function searchOf(place) {
  const query = new URLSearchParams()
  if (place.view !== 'inbox') query.set('v', place.view)
  if (place.view === 'project' && place.project) query.set('name', place.project)
  if (place.view === 'setup' && place.step) query.set('s', place.step)
  if (place.view === 'history' && place.find) query.set('q', place.find)
  if (place.only.length > 0) query.set('p', place.only.join(','))
  const said = query.toString().replaceAll('%2C', ',')
  return said === '' ? '' : `?${said}`
}

/** Whether a row's project is inside the filter: no filter is everything. */
export const inFilter = (only, project) => only.length === 0 || only.includes(project)

/** The second half of a task's id: what a person calls it. */
export const nameOf = (task) => task.slice(task.indexOf('/') + 1)

/** What waits on the person in one task: a command, a question, or what its agent put up. */
export const asksOf = (task) =>
  task.wantsYou || task.question || task.approval !== null || task.asked !== null

/** Whether a command is shown whole, so it may be allowed: the away view's `shownWhole`. */
export const shownWhole = (approval) =>
  approval !== null &&
  approval.command !== null &&
  approval.command.trim() !== '' &&
  approval.notShown === 0

/** The group one task goes in, or null where it is not the Inbox's. */
function groupOfTask(task) {
  if (asksOf(task)) return 'asks'
  if (task.mark === 'failed' || task.stalled) return 'stuck'
  if (task.parked) return 'held'
  return null
}

/** Queued work that is held for trouble or set aside, which a person puts back. */
const heldQueued = (row) =>
  row.state.kind === 'held' || (row.state.kind === 'paused' && row.state.parked)

/**
 * The Inbox's sections inside the filter, each with its rows, and how many rows
 * are outside it. A proposal is about no project, so no filter leaves it out.
 * A task that is also queued is one row: its queue row, which says why it waits.
 *
 * A request from outside waiting on a person (`requests`, Intake's rows in
 * `proposed`, `held` or `failure`) is one row too, in place of the parked
 * tasks it made: what is waiting is the request, and approving it is the press.
 */
export function forYouOf(glance, proposals, only, requests = []) {
  const rows = []
  const ofRequests = new Set(requests.flatMap((one) => one.work.map((work) => work.task)))
  const queuedHeld = new Map(
    (glance?.queue ?? [])
      .filter((row) => heldQueued(row) && !ofRequests.has(row.task))
      .map((row) => [row.task, row]),
  )
  for (const task of glance?.tasks ?? []) {
    if (ofRequests.has(task.task)) continue
    const group = groupOfTask(task)
    if (group === null) continue
    const queued = group === 'held' ? (queuedHeld.get(task.task) ?? null) : null
    if (queued !== null) continue
    rows.push({ key: `task:${task.task}`, group, kind: 'task', project: task.project, task })
  }
  for (const request of requests)
    rows.push({
      key: `request:${request.item}`,
      group: 'requests',
      kind: 'request',
      project: request.project,
      request,
    })
  for (const queued of queuedHeld.values())
    rows.push({
      key: `queued:${queued.task}`,
      group: 'held',
      kind: 'queued',
      project: queued.project,
      queued,
    })
  const inside = rows.filter((row) => inFilter(only, row.project))
  const asked = (proposals ?? []).map((one) => ({
    key: `proposal:${one.id}`,
    group: 'proposed',
    kind: 'proposal',
    project: null,
    proposal: one,
  }))
  const shown = [...inside, ...asked]
  return {
    sections: FOR_YOU.map((group) => ({
      ...group,
      rows: shown.filter((row) => row.group === group.key),
    })).filter((section) => section.rows.length > 0),
    count: shown.length,
    outside: rows.length - inside.length,
  }
}

/** The projects, inside the filter, those that need the person first, each with its counts. */
export function projectsOf(glance, only) {
  const all = glance?.projects ?? []
  const shown = all.filter((one) => inFilter(only, one.name))
  return {
    projects: [...shown].sort(
      (a, b) =>
        (b.wantsYou > 0) - (a.wantsYou > 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    ),
    outside: all.length - shown.length,
  }
}

/**
 * One project's screen, to look at, in the design's order: what needs you,
 * what works, its queue in order with why each waits and which starts next,
 * then what is held or set aside. Null where the glance has no such project.
 */
export function projectScreenOf(glance, name) {
  const project = (glance?.projects ?? []).find((one) => one.name === name) ?? null
  if (project === null) return null
  const tasks = (glance?.tasks ?? []).filter((one) => one.project === name)
  const queue = (glance?.queue ?? []).filter((one) => one.project === name)
  const queuedIds = new Set(queue.map((one) => one.task))
  const waiting = queue.filter((one) => !heldQueued(one))
  const next = waiting.find((one) => one.state.kind === 'ready') ?? null
  return {
    project,
    asks: tasks.filter(asksOf),
    working: tasks.filter(
      (one) => !asksOf(one) && (one.mark === 'working' || one.mark === 'idle') && !one.parked,
    ),
    stuck: tasks.filter(
      (one) => !asksOf(one) && (one.mark === 'failed' || one.stalled) && !one.parked,
    ),
    queue: waiting,
    next: next?.task ?? null,
    // Nothing can start: the first one's own words say why it waits.
    blocked: waiting.length > 0 && next === null ? waiting[0] : null,
    held: [
      ...queue.filter(heldQueued),
      ...tasks.filter((one) => one.parked && !queuedIds.has(one.task) && !asksOf(one)),
    ],
  }
}

/** What the desk asks `/v1/history` for where the page is: its projects and its words. */
export function historyPath(place) {
  const query = new URLSearchParams()
  if (place.only.length > 0) query.set('p', place.only.join(','))
  if (place.find) query.set('q', place.find)
  const said = query.toString().replaceAll('%2C', ',')
  return said === '' ? '/v1/history' : `/v1/history?${said}`
}

/** The first line of somebody's words that says anything, or '' where none does. */
const firstLine = (words) =>
  String(words ?? '')
    .split('\n')
    .map((one) => one.trim())
    .find((one) => one !== '') ?? ''

/**
 * The first line of what queued work's agent will be told, as the project's
 * own look said it (`look`'s `queued[].told`), with `…` where it carries on —
 * so a row in the queue says what the work is *for* without opening it. ''
 * where the look has not answered or said nothing of it: never invented.
 */
export function toldOf(standing, task) {
  const one = (standing?.queued ?? []).find((queued) => queued.task === task)
  if (one === undefined) return ''
  const line = firstLine(one.told)
  if (line === '') return ''
  const more = one.cut > 0 || one.told.trim() !== line
  return more ? `${line}…` : line
}

/** What a schedule does each time, by its kind: what its look says of it. */
const DOES = {
  agent: 'starts an agent',
  ask: 'asks the orchestrator',
  watch: 'looks',
}

/**
 * What a schedule runs and when, in a line: when it runs and its next run (or
 * that it is paused), what it does each time, and the first line of what it
 * is told — where a server new enough to send that said it.
 */
export function scheduleSays(one, clock) {
  const when = `${one.when}${one.paused ? ' · paused' : one.next ? ` · next ${clock(one.next)}` : ''}`
  const does = DOES[one.kind] ?? ''
  const told = firstLine(one.prompt)
  return {
    when: does === '' ? when : `${when} · ${does}`,
    told: told === '' ? '' : `${told}${String(one.prompt).trim() !== told ? '…' : ''}`,
  }
}
