// Where the agents were last left (project, agent, tab), as addresses of this
// page kept on this device (`assets.test.ts`): Agents goes back there from Tade
// or the Inbox, after a reload too. Each project also keeps the last agent open
// in it for its tab. Another machine's place is never kept with this machine's.

import { DESK, HOME, onShells, onTimeline, onTree, pathOf, placeOf } from './place.js'

const AGENTS_AT_KEY = 'tade.next.agentsAt'

/** The address a place leaves the agents at, or null where it is not among them. */
export function agentsAtOf(place) {
  if (place.view === 'agents' && (place.project !== null || place.task !== null))
    return pathOf({ ...HOME, view: 'agents', project: place.project, task: place.task })
  if (
    ((onShells(place) && place.list !== true) || onTree(place) || onTimeline(place)) &&
    place.project !== null
  )
    return pathOf(place)
  return null
}

/** A kept address this page may go to, else null. */
export function agentsAtIn(kept) {
  if (typeof kept !== 'string' || kept.length > 2_000) return null
  if (kept !== DESK && !kept.startsWith(`${DESK}?`)) return null
  return new URLSearchParams(kept.slice(DESK.length + 1)).has('m') ? null : kept
}

function emptyKept() {
  return { held: null, projects: new Map() }
}

/** The old plain address and the new address-plus-project map, under the one key. */
function readKept() {
  try {
    const kept = globalThis.localStorage?.getItem(AGENTS_AT_KEY)
    if (typeof kept !== 'string') return emptyKept()
    if (!kept.startsWith('{')) return { held: agentsAtIn(kept), projects: new Map() }
    const read = JSON.parse(kept)
    if (typeof read !== 'object' || read === null || Array.isArray(read)) return emptyKept()
    return { held: agentsAtIn(read.at), projects: projectsAtIn(read.projects) }
  } catch {
    return emptyKept()
  }
}

function keepValue(value) {
  try {
    globalThis.localStorage?.setItem(AGENTS_AT_KEY, value)
  } catch {
    // Kept for this page only.
  }
}

function keptValue(held, projects) {
  return projects.size === 0
    ? (held ?? '')
    : JSON.stringify({ at: held, projects: Object.fromEntries(projects) })
}

/** Where the agents were left on this device, or null. */
export function agentsAtKept() {
  return readKept().held
}

/** Keep where the agents are left now; any other place leaves the last one. */
export function agentsAtKeep(place, was) {
  const at = agentsAtOf(place)
  if (at === null || at === was) return was
  keepValue(keptValue(at, readKept().projects))
  return at
}

// Back and a gone agent are its own project's Agents list on the same machine,
// whatever address opened it (`desk-agents-at.test.ts`).
const agentIn = (place) => /^([^/:]+)\/[^/]+$/.exec(place.task ?? '')
const listTo = (place) => {
  const agent = agentIn(place)
  if (agent === null && place.view !== 'agents') return null
  return {
    ...place,
    view: 'agents',
    project: agent?.[1] ?? place.project,
    task: null,
    item: null,
  }
}

export const backToList = (place) =>
  place.task !== null && (place.view === 'agents' || agentIn(place) !== null)

export function goneTo(place, open, had) {
  if (!had || open !== null || !/^(ask:.+|[^/:]+\/[^/]+)$/.test(place.task ?? '')) return null
  return listTo(place) ?? { ...place, task: null, item: null }
}

/** The agent row a place names, still here and not merely queued work. */
const agentRow = (rows, id, project) =>
  rows.find(
    (row) =>
      row.kind === 'task' &&
      row.id === id &&
      row.project === project &&
      !row.queued &&
      row.group !== 'queue',
  )

/** A kept address for this project's agent on this page and this machine, else null. */
function agentAt(kept, project) {
  if (typeof kept !== 'string' || agentsAtIn(kept) !== kept) return null
  const place = placeOf(kept.slice(DESK.length))
  const agent = agentIn(place)
  return place.view === 'agents' && place.project === project && agent?.[1] === project
    ? place
    : null
}

/**
 * Where a press on another project's tab goes, at every screen size. From an
 * agent, its last agent still here opens, else the project's list; from a list, the list.
 * The agent in front is never carried into another project.
 */
function projectTo(from, project, rows, kept) {
  const list = { ...HOME, view: 'agents', project, machine: from.machine ?? 'here' }
  const open = agentIn(from)
  if (open === null || agentRow(rows, from.task, open[1]) === undefined) return list
  const remembered = agentAt(kept, project)
  if (remembered === null || agentRow(rows, remembered.task, project) === undefined) return list
  return { ...list, task: remembered.task }
}

/** The last agent open in each project, as read from this device. */
function projectsAtIn(kept) {
  const out = new Map()
  if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return out
  for (const [project, at] of Object.entries(kept)) {
    const place = agentAt(at, project)
    if (place !== null) out.set(project, pathOf(place))
  }
  return out
}

/**
 * One page's hold of it: `at` for the link, `seen` after a paint, `back` and
 * `project` for presses.
 */
export function agentsAtHeld() {
  const read = readKept()
  let held = read.held
  const projects = read.projects
  return {
    at: (here = true) => (here ? held : null),
    seen(place, here = true) {
      if (!here) return
      const at = agentsAtOf(place)
      let changed = at !== null && at !== held
      if (changed) held = at
      const agent = agentIn(place)
      if (agent !== null) {
        const project = agent[1]
        const agentAt = pathOf({ ...HOME, view: 'agents', project, task: place.task })
        if (projects.get(project) !== agentAt) {
          projects.set(project, agentAt)
          changed = true
        }
      }
      if (changed) keepValue(keptValue(held, projects))
    },
    back: (fallback, from) =>
      held === null || from?.task != null || from?.view === 'agents'
        ? fallback
        : placeOf(held.slice(DESK.length)),
    project: (from, project, rows, here = true) =>
      projectTo(from, project, rows, here ? (projects.get(project) ?? null) : null),
  }
}
