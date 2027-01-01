import type { Waiting } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { AGAIN_MS, Undecided, undecidedSays } from '../../src/wire/undecided.ts'

// What waits on the orchestrator, said again until it is decided: after every
// compaction, whole, and an item again once it has sat `AGAIN_MS` since it was
// last said. Five leftovers once sat "WITH TADE" for 54 minutes because the
// one message that put them there was folded into a summary.

const proposal = (task: string, since: number): Waiting => ({
  key: `proposal:${task}`,
  rev: String(since),
  kind: 'proposal',
  group: 'tade',
  owner: 'orchestrator',
  project: 'app',
  task,
  since,
  says: `fix ${task}`,
  options: [],
  recommended: null,
  asked: null,
  seen: false,
})

function undecided(items: Waiting[]) {
  let now = 1_000_000
  const told: string[] = []
  const noted: string[] = []
  let state = initialState()
  const wire = {
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => now,
    draw: () => {},
  } as unknown as Wiring
  let busy = false
  /** On a turn: what it is told waits for `free`. */
  let holding = false
  const held: (() => void)[] = []
  const one = new Undecided(wire, {
    waiting: () => items,
    orchestrator: () => ({
      started: true,
      tell: async (text) => {
        const send = () => {
          const words = typeof text === 'string' ? text : text()
          if (words !== null) told.push(words)
        }
        if (holding) held.push(send)
        else send()
      },
      note: (text) => noted.push(text),
    }),
    busy: () => busy,
  })
  return {
    one,
    told,
    noted,
    later: (ms: number) => {
      now += ms
    },
    setBusy: (is: boolean) => {
      busy = is
    },
    now: () => now,
    hold: () => {
      holding = true
    },
    free: () => {
      holding = false
      for (const send of held.splice(0)) send()
    },
  }
}

describe('what waits on the orchestrator, said again until decided', () => {
  it('says everything still waiting on it after a compaction, and nothing of the person’s', () => {
    const items = [
      proposal('app/ledger', 1),
      proposal('app/readme', 2),
      { ...proposal('app/theirs', 3), owner: 'person' as const },
    ]
    const t = undecided(items)
    t.one.compacted()
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('Your conversation was just summarised')
    expect(t.told[0]).toContain('- app/ledger: fix app/ledger (tade_proposal_decide')
    expect(t.told[0]).toContain('- app/readme: fix app/readme')
    expect(t.told[0]).not.toContain('app/theirs')
  })

  it('says an item again once it has sat undecided for a while, and not before', () => {
    const t = undecided([proposal('app/ledger', 1_000_000)])
    t.one.beat(t.now())
    expect(t.told).toEqual([])
    t.later(AGAIN_MS - 1)
    t.one.beat(t.now())
    expect(t.told).toEqual([])
    t.later(1)
    t.one.beat(t.now())
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('Still waiting on you to decide')
    // And not again until another while has gone by.
    t.later(AGAIN_MS - 1)
    t.one.beat(t.now())
    expect(t.told).toHaveLength(1)
  })

  it('waits for a turn to be over before saying it again by the clock', () => {
    const t = undecided([proposal('app/ledger', 1_000_000)])
    t.one.beat(t.now())
    t.later(AGAIN_MS)
    t.setBusy(true)
    t.one.beat(t.now())
    expect(t.told).toEqual([])
    t.setBusy(false)
    t.one.beat(t.now())
    expect(t.told).toHaveLength(1)
  })

  it('says nothing once nothing waits on it', () => {
    const t = undecided([])
    t.one.compacted()
    t.later(AGAIN_MS * 2)
    t.one.beat(t.now())
    expect(t.told).toEqual([])
    expect(undecidedSays([], 'compacted', String)).toBeNull()
  })

  it('makes the list as it is sent: without what was decided meanwhile, and not at all once all of it was', () => {
    const items = [proposal('app/ledger', 1), proposal('app/readme', 2)]
    const t = undecided(items)
    t.hold()
    t.one.compacted()
    items.shift()
    t.free()
    expect(t.told).toHaveLength(1)
    expect(t.told[0]).toContain('everything still waiting on you to decide (1)')
    expect(t.told[0]).not.toContain('app/ledger')
    t.hold()
    t.one.compacted()
    items.length = 0
    t.free()
    expect(t.told).toHaveLength(1)
    expect(t.noted).toEqual([])
  })
})
