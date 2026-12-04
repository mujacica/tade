// The person's other machines, as the machine this page talks to has seen
// them (`machines` on the snapshot): which are up, and which closed, slept or
// went without a word — so a phone looking at the VPS is told the Mac is
// closed, and that the VPS carries on with its own work regardless.
//
// Pure: rows in, words out. The words are the window's own
// (`seenSaid` in `@tade/core`), held equal by `test/machines-client.test.ts`.

import { shortClockOf } from './figures.js'

/** Every machine, the ones that are not up first, then by name. */
export function machinesOf(store) {
  const rows = seenIn(store)
  return [...rows].sort(
    (a, b) =>
      Number(a.state === 'up') - Number(b.state === 'up') ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  )
}

/** The same in the few words there is room for beside its name: `lost 14:02`. */
export function machineShort(row) {
  if (row.way === 'here' || row.state === 'up') return 'up'
  return `${row.state} ${shortClockOf(row.since)}`
}

/* ── every machine's rows on one page ──────────────────────────────────────── */

/** This machine, as a store's machine; another is its name. */
export const HERE = ''

/**
 * Each store the Desk draws, this machine's first and then each other's
 * copy by name: `{ machine, store, up }`, this machine always up. `picked`
 * narrows it to one machine (`HERE` this one); `null` is every machine.
 */
export function storesDrawn(store, picked = null) {
  const up = new Set(
    seenIn(store)
      .filter((row) => row.state === 'up')
      .map((row) => row.name),
  )
  const copies = copiesIn(store)
  return [
    { machine: HERE, store, up: true },
    ...[...copies.keys()].sort(byName).map((machine) => ({
      machine,
      store: copies.get(machine),
      up: up.has(machine),
    })),
  ].filter((one) => picked === null || picked === one.machine)
}

const copiesIn = (store) => (store?.copies instanceof Map ? store.copies : new Map())
const seenIn = (store) => (Array.isArray(store?.machines) ? store.machines : [])
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
