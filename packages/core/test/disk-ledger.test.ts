import { describe, expect, it } from 'vitest'
import {
  DAY_MS,
  diskCapQuestion,
  diskCapSays,
  diskLedgerFrom,
  grewSaid,
  measuresOf,
  pastSoftCap,
} from '../src/disk-ledger.ts'
import type { TadeEvent } from '../src/events.ts'

// The disk ledger is a fold over `disk_measured` lines: growth since a time,
// by folder and by agent, with a shared folder never put down to one agent.

const NOW = Date.parse('2026-12-28T12:00:00Z')
const GB = 1e9

let seq = 0
function look(hoursAgo: number, folders: unknown[]): TadeEvent {
  return {
    seq: ++seq,
    ts: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    type: 'disk_measured',
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: { folders },
  } as TadeEvent
}

const tree = (bytes: number | null) => ({
  path: '/w/shop-a',
  bytes,
  kind: 'work',
  tasks: ['shop/a'],
  shared: false,
})
const build = (bytes: number) => ({
  path: '/dd/A-x',
  bytes,
  kind: 'build',
  tasks: ['shop/a'],
  shared: false,
})
const checkout = (bytes: number) => ({
  path: '/code/shop',
  bytes,
  kind: 'work',
  tasks: ['shop/b', 'shop/c'],
  shared: true,
})

describe('the disk ledger', () => {
  it('says each folder’s growth since the look before the span, biggest first', () => {
    const events = [
      look(30, [tree(1 * GB), checkout(5 * GB)]),
      look(2, [tree(4 * GB), checkout(6 * GB), build(2 * GB)]),
      look(1, [tree(3 * GB), checkout(7 * GB), build(3 * GB)]),
    ]
    const ledger = diskLedgerFrom(events, NOW - DAY_MS)
    expect(ledger.looks).toBe(2)
    expect(ledger.folders.map((one) => [one.path, one.grew])).toEqual([
      // A tie goes by path.
      ['/code/shop', 2 * GB],
      ['/w/shop-a', 2 * GB],
      // First measured inside the span: it grew from its first look.
      ['/dd/A-x', 1 * GB],
    ])
  })

  it('puts an agent’s own folders down to it, and a shared one to nobody', () => {
    const events = [
      look(30, [tree(1 * GB), checkout(5 * GB)]),
      look(1, [tree(3 * GB), checkout(9 * GB), build(2 * GB)]),
    ]
    const ledger = diskLedgerFrom(events, NOW - DAY_MS)
    const a = ledger.agents.find((one) => one.task === 'shop/a')
    expect(a?.grew).toBe(2 * GB)
    const b = ledger.agents.find((one) => one.task === 'shop/b')
    expect(b).toMatchObject({ grew: 0, sharing: ['/code/shop'] })
  })

  it('never counts a folder no look could size as nought', () => {
    const ledger = diskLedgerFrom([look(30, [tree(1 * GB)]), look(1, [tree(null)])], NOW - DAY_MS)
    expect(ledger.folders).toEqual([])
    expect(measuresOf(look(1, [{ nope: 1 }, tree(null)]))).toHaveLength(1)
  })

  it('asks once about an agent past the soft cap, and never for a shared folder', () => {
    const events = [
      look(30, [tree(1 * GB), checkout(1 * GB)]),
      look(1, [tree(13 * GB), checkout(40 * GB)]),
    ]
    const past = pastSoftCap(events, 10 * GB, new Set())
    expect(past.map((one) => one.task)).toEqual(['shop/a'])
    expect(pastSoftCap(events, 10 * GB, new Set([diskCapQuestion('shop/a')]))).toEqual([])
    expect(pastSoftCap(events, 0, new Set())).toEqual([])
    expect(diskCapSays(past[0] as never, 10 * GB)).toContain('Nothing was stopped')
    expect(grewSaid(-1024)).toBe('−1.0 KiB')
  })
})
