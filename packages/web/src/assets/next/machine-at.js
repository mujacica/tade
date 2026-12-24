// Where each machine on the rail was last left on this device — its project,
// its agent, the Work screen open — as an address (`place.js`), so choosing a
// machine again lands where you were on it. **Choosing another never clears
// the one you left** (asked for on 23 Dec: laptop, server, laptop, server,
// each with its agent still open). Kept per device, as `agents-at.js` keeps
// this machine's agents, and after a reload too.
//
// Pure but for `localStorage`, which a private window may refuse: then it is
// kept for this page alone.

import { emptyStore } from '../store.js'
import { DESK, HOME, pathOf, placeOf } from './place.js'

const MACHINE_AT_KEY = 'tade.next.machineAt'

/** The most machines kept: far more than anybody links, and a bound on what a device holds. */
const MOST = 32

/** Whether an address is somewhere to come back to on a machine: anything but its Inbox, which is every machine's. */
export function keptOn(place) {
  return place.view !== 'you'
}

/** What is kept, as read: machine id to address, each one this page may go to. */
export function machineAtIn(kept) {
  const out = new Map()
  if (typeof kept !== 'string' || kept.length > 64_000) return out
  let read = null
  try {
    read = JSON.parse(kept)
  } catch (err) {
    // What another page or an older one left that is not JSON is nothing kept; anything else is not ours to hide.
    if (err instanceof SyntaxError) return out
    throw err
  }
  if (typeof read !== 'object' || read === null || Array.isArray(read)) return out
  for (const [id, at] of Object.entries(read)) {
    if (typeof at !== 'string' || at.length > 2_000) continue
    if (at !== DESK && !at.startsWith(`${DESK}?`)) continue
    out.set(id, at)
    if (out.size >= MOST) break
  }
  return out
}

function kept() {
  try {
    return machineAtIn(globalThis.localStorage?.getItem(MACHINE_AT_KEY))
  } catch {
    return new Map()
  }
}

function keep(all) {
  try {
    globalThis.localStorage?.setItem(MACHINE_AT_KEY, JSON.stringify(Object.fromEntries(all)))
  } catch {
    // Kept for this page only.
  }
}

/** One page's hold of it: `seen` after each paint, `back` when a machine is chosen. */
export function machineAtHeld() {
  const held = kept()
  return {
    /** Where the page is now, written down under its machine. */
    seen(place) {
      if (!keptOn(place)) return
      const id = place.machine ?? 'here'
      const at = pathOf(place)
      if (held.get(id) === at) return
      held.delete(id)
      held.set(id, at)
      while (held.size > MOST) held.delete(held.keys().next().value)
      keep(held)
    },
    /** Where a machine was left, or `fallback` where it was never left anywhere. */
    back(id, fallback = { ...HOME, view: 'agents', machine: id }) {
      const at = held.get(id)
      if (at === undefined) return fallback
      const place = placeOf(at.slice(DESK.length))
      return { ...place, machine: id }
    },
  }
}

/**
 * What the page holds of its machines' projections: the store drawn (`store`),
 * this machine's own (`own`, which the rail and the Inbox read whatever is
 * drawn: it counts every machine) and each machine's kept by its id, so one
 * chosen again is drawn at once from what it last said.
 */
export function storesFor() {
  const store = emptyStore()
  return { store, own: store, stores: new Map([['here', store]]) }
}

/**
 * Where choosing a machine lands, written into the address so a reload and
 * Back land there: where it was left on this device, else its agents — the
 * agent named, where one is — and never this machine's Inbox, which is every
 * machine's and its own tile.
 */
export function chosenPlace(at, id, agent, now, history) {
  const back =
    agent === null
      ? at.back(id)
      : { ...HOME, view: 'agents', project: agent.project, task: agent.task }
  const next = { ...(back.view === 'you' ? { ...back, view: 'agents' } : back), machine: id }
  const path = pathOf(next)
  const here = `${globalThis.location?.pathname ?? ''}${globalThis.location?.search ?? ''}`
  if (here !== path) history().pushState({}, '', path)
  return next.task === null && now.machine === id && now.view !== 'you'
    ? { ...now, machine: id }
    : next
}

/**
 * Draw the machine `place` is on: its store. This machine's own stream is
 * always open — the rail and the Inbox are read from it, and they count every
 * machine — and another machine's is followed beside it on one of its own
 * (`?m=`), made by `open(id, store)` and closed when it is left.
 */
export function followIn(held, place, open) {
  const id = place.machine ?? 'here'
  if (!held.stores.has(id)) held.stores.set(id, emptyStore())
  const store = held.stores.get(id)
  if (store === held.store) return
  held.store = store
  held.there?.close()
  held.there = id === 'here' ? null : open(id, store)
}

/**
 * Where an address the page goes to is, on the machine chosen now: inside a
 * machine every screen is that machine's, so one that names none keeps it —
 * but the Inbox, which is every machine's and so this one's.
 */
export function onMachine(next, now) {
  if (next.view === 'you') return { ...next, machine: 'here' }
  if (next.machine === undefined || next.machine === 'here')
    return { ...next, machine: now.machine ?? 'here' }
  return next
}

/** What another machine's stream is told that only this machine's own needs: nothing to do. */
export const QUIET = Object.freeze({
  back() {},
  devices() {},
  reload() {},
  restart() {},
  ending: () => false,
})
