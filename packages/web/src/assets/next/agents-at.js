// Where the agents were last left (project, agent, tab) as an address, kept on
// this device (`assets.test.ts`): Agents goes back there from Tade or the
// Inbox, after a reload too. Another machine's place is never kept.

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

/** Where the agents were left on this device, or null. */
export function agentsAtKept() {
  try {
    return agentsAtIn(globalThis.localStorage?.getItem(AGENTS_AT_KEY))
  } catch {
    return null
  }
}

/** Keep where the agents are left now; any other place leaves the last one. */
export function agentsAtKeep(place, was) {
  const at = agentsAtOf(place)
  if (at === null || at === was) return was
  try {
    globalThis.localStorage?.setItem(AGENTS_AT_KEY, at)
  } catch {
    // Kept for this page only.
  }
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

/** One page's hold of it: `at` for the link, `seen` after a paint, `back` for the press. */
export function agentsAtHeld() {
  let held = agentsAtKept()
  return {
    at: (here = true) => (here ? held : null),
    seen(place, here = true) {
      if (here) held = agentsAtKeep(place, held)
    },
    back: (fallback, from) =>
      held === null || from?.task != null || from?.view === 'agents'
        ? fallback
        : placeOf(held.slice(DESK.length)),
  }
}
