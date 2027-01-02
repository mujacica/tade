// Where each machine on the rail was last left on this device, as an address
// (`place.js`): choosing another never clears the one you left (23 Dec;
// `desk-machine-at.test.ts`). A private window that refuses `localStorage`
// keeps it for this page alone.

import { emptyStore } from '../store.js'
import { backToList } from './agents-at.js'
import { DESK, HOME, onEveryTodo, pathOf, placeOf } from './place.js'

const MACHINE_AT_KEY = 'tade.next.machineAt'

/** The most machines kept: far more than anybody links, and a bound on what a device holds. */
const MOST = 32

/**
 * The agents of where somebody is: that project's list, with the agent open there. Null where the
 * place has neither, as the Inbox and every other screen that is no machine's agents.
 */
export function agentsIn(place) {
  const agent = backToList(place) ? place.task : null
  if (agent === null && place.view !== 'agents' && place.project === null) return null
  const [, project = place.project] = /^([^/:]+)\/[^/]+$/.exec(agent ?? '') ?? []
  const { projects, byProject, machine } = place
  return { ...HOME, projects, byProject, machine, view: 'agents', project, task: agent }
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
    /** The agents the page is at, written down under their machine: any other screen leaves the last. */
    seen(place) {
      const agents = agentsIn(place)
      if (agents === null) return
      const id = place.machine ?? 'here'
      const at = pathOf(agents)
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
      // An older page kept whichever screen it was: what is come back to is the agents.
      const place = agentsIn(placeOf(at.slice(DESK.length)))
      return place === null ? fallback : { ...place, machine: id }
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
 * Where a press on a machine lands, its address pushed: always its list of agents, the machine you
 * are on included, whatever screen it was left at (Amir, 1 Jan). The agent left open there is beside
 * the list (23 Dec) where there is a beside; `beside` false, a phone, is the list alone. `agent`
 * names one instead, as a row of the Inbox does.
 */
export function chosenPlace(at, id, agent, now, history, beside = true) {
  const mine = (now.machine ?? 'here') === id ? agentsIn(now) : null
  const back =
    agent === null
      ? (mine ?? at.back(id))
      : { ...HOME, view: 'agents', project: agent.project, task: agent.task }
  const next = { ...back, task: agent === null && !beside ? null : back.task, machine: id }
  const path = pathOf(next)
  const here = `${globalThis.location?.pathname ?? ''}${globalThis.location?.search ?? ''}`
  if (here !== path) history().pushState({}, '', path)
  return next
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
 * but the Inbox, which is every machine's and so this one's, and every to-do, a
 * list only this machine's page reads.
 */
export function onMachine(next, now) {
  if (next.view === 'you' || onEveryTodo(next)) return { ...next, machine: 'here' }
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
