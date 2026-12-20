import { describe, expect, it } from 'vitest'
import {
  inboxCounts,
  inboxParts,
  machineCounts,
  machineCountsOf,
  machineParts,
  railText,
} from '../src/rail-said.ts'

// What a rail tile says under its name, for the window and the away view
// alike: what is going on there, counted, fitted to its room and never cut.

describe('a machine’s line', () => {
  it('counts its agents by state, in a fixed order, and says idle or all done with nothing going', () => {
    const counts = machineCounts([
      { mark: 'working' },
      { mark: 'working' },
      { mark: 'working' },
      { mark: 'needs-you' },
      { mark: 'idle' },
      { mark: 'stopped' },
    ])
    expect(railText(machineParts(counts))).toBe('3 running · 1 waiting')
    expect(railText(machineParts(machineCounts([])))).toBe('idle')
    expect(railText(machineParts(machineCounts([{ mark: 'done' }])))).toBe('all done')
    // Something only sitting there is not done: idle, not all done.
    expect(railText(machineParts(machineCounts([{ mark: 'done' }, { mark: 'parked' }])))).toBe(
      'idle',
    )
  })

  it('files a stalled agent with what failed, as the Inbox does', () => {
    expect(machineCounts([{ mark: 'working', stalled: true }])).toMatchObject({
      running: 0,
      failing: 1,
    })
    expect(machineCountsOf({ working: 2, failed: 1 }, 1)).toMatchObject({ running: 1, failing: 2 })
  })

  it('says at most three, and gives up what matters least when it must', () => {
    const counts = machineCountsOf({ working: 2, 'needs-you': 1, failed: 1, queued: 4 })
    expect(railText(machineParts(counts))).toBe('2 running · 1 waiting · 1 failing')
    // Shorter words first, the least important first; then a count fewer.
    expect(railText(machineParts(counts, 26))).toBe('2 run · 1 waiting · 1 fail')
    expect(railText(machineParts(counts, 23))).toBe('2 run · 1 wait · 1 fail')
    expect(railText(machineParts(counts, 20))).toBe('1 waiting · 1 fail')
    expect(railText(machineParts(counts, 17))).toBe('1 wait · 1 fail')
    expect(railText(machineParts(counts, 6))).toBe('1 wait')
  })

  it('tells each part by what it counts, so a surface paints it in its own tone', () => {
    expect(
      machineParts(machineCountsOf({ working: 1, failed: 1 })).parts.map((one) => one.key),
    ).toEqual(['running', 'failing'])
    expect(machineParts(machineCounts([])).parts[0]?.key).toBeNull()
  })
})

describe('the Inbox’s line', () => {
  it('counts what is in it by kind, what Tade has as Tade’s, and says clear when empty', () => {
    const counts = inboxCounts([
      { group: 'asks' },
      { group: 'asks' },
      { group: 'decide' },
      { group: 'asks', owner: 'orchestrator' },
    ])
    expect(railText(inboxParts(counts))).toBe('2 questions · 1 document · 1 with Tade')
    expect(railText(inboxParts(inboxCounts([])))).toBe('clear')
    expect(railText(inboxParts(inboxCounts([{ group: 'stuck' }])))).toBe('1 stuck')
  })

  it('says how many need you where the kinds do not fit', () => {
    const counts = inboxCounts([{ group: 'asks' }, { group: 'asks' }, { group: 'decide' }])
    expect(railText(inboxParts(counts, 13))).toBe('2 ask · 1 doc')
    expect(railText(inboxParts(counts, 10))).toBe('3 need you')
  })
})
