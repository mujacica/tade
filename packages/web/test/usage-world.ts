import { applySnapshot, emptyStore } from '../src/assets/store.js'
import type { SnapshotInput } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, plan, reach } from './fixtures.ts'

// Three accounts: one recorded as paid per token that reports limits all the
// same, one whose reading is remembered and nearly full, and one that has said
// nothing.

const HOUR = 3_600_000

export const usagePlans = () => [
  plan({
    harness: 'durable',
    account: null,
    ownName: 'pickleball',
    pays: 'per-token',
    windows: [
      { label: '5h', used: 78, resetsAt: NOW + 4 * HOUR },
      { label: '7d', used: 0, resetsAt: NOW + 98 * HOUR },
    ],
  }),
  plan({
    harness: 'durable',
    account: 'personal',
    at: NOW - 3 * HOUR,
    remembered: true,
    windows: [
      { label: '5h', used: 96, resetsAt: NOW + 4.8 * HOUR },
      { label: '7d', used: 61, resetsAt: NOW + 87 * HOUR },
    ],
  }),
  plan({
    harness: 'durable',
    account: 'gcore',
    at: null,
    windows: [],
    cannotTell: 'none of its agents has replied',
  }),
]

export function usageStore(over: Partial<SnapshotInput> = {}) {
  const store = emptyStore()
  const input = deskInput({ reach: reach(), plans: usagePlans(), ...over })
  applySnapshot(store, projector(input, NOW).snapshot())
  return store
}
