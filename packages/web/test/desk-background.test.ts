import { describe, expect, it } from 'vitest'
import { applyDelta, applySnapshot, emptyStore } from '../src/assets/store.js'
import { backgroundOut } from '../src/foot.ts'
import { DeltaSchema, PROTOCOL_VERSION, SnapshotSchema } from '../src/protocol.ts'

// What the orchestrator left running, as a page is sent it: cleaned of keys and
// paths before it crosses, each a Stop in the foot, and carried whole by a delta.

const NOW = Date.parse('2026-12-27T12:00:00Z')

describe('background jobs on the page', () => {
  it('cleans what each job says of keys and paths before a page is sent it, and caps how many', () => {
    const jobs = backgroundOut(
      [
        { id: 'j-aaaaaa', what: 'curl with sk-abcdefghijklmnopqrstuvwx', kind: 'command', at: NOW },
        { id: 'j-bbbbbb', what: 'Find the disk hog', kind: 'helper', at: NOW - 90_000 },
      ],
      [],
    )
    expect(jobs[0]?.what).not.toContain('sk-abcdefghijklmnopqrstuvwx')
    expect(jobs[1]).toEqual({
      id: 'j-bbbbbb',
      what: 'Find the disk hog',
      kind: 'helper',
      at: new Date(NOW - 90_000).toISOString(),
    })
    const many = Array.from({ length: 30 }, (_, at) => ({
      id: `j-${String(at).padStart(6, '0')}`,
      what: 'x',
      kind: 'command' as const,
      at: NOW,
    }))
    expect(backgroundOut(many, [])).toHaveLength(16)
  })

  it('takes them from a snapshot and a delta, whole, and an older Tade’s none as none', () => {
    const job = { id: 'j-cccccc', what: 'du', kind: 'command', at: new Date(NOW).toISOString() }
    expect(SnapshotSchema.shape.background.safeParse([job]).success).toBe(true)
    expect(DeltaSchema.shape.background.safeParse([{ ...job, id: 'nope' }]).success).toBe(false)
    const store = emptyStore()
    // An older Tade sends none, which a page reads as none.
    expect(store.background ?? []).toEqual([])
    applySnapshot(store, {
      v: PROTOCOL_VERSION,
      pages: {},
      fresh: { rev: 1, at: new Date(NOW).toISOString() },
      background: [job],
    } as never)
    expect(store.background).toEqual([job])
    applyDelta(store, { v: PROTOCOL_VERSION, set: {}, del: {}, background: [] } as never)
    expect(store.background).toEqual([])
  })
})
