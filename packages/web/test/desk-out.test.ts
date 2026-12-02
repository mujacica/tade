import { describe, expect, it } from 'vitest'
import { clockRev, DeskOutSchema, queueRev } from '../src/desk.ts'
import type { SnapshotInput } from '../src/input.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { SpendOutSchema } from '../src/spend-out.ts'
import { clock, desk, input, NOW, PRIVATE, project, queued, reach } from './fixtures.ts'

// What a project says of itself to the Desk, as it crosses: what the window did
// not know goes out as not known, and what is not there at all is an older Tade.

const crossed = (over: Partial<SnapshotInput>) =>
  snapshotOf(input({ reach: reach(), ...over }), NOW)
const deskOf = (over: Parameters<typeof project>[0]) =>
  crossed({ projects: [project(over)] }).projects[0]?.desk

describe('a project’s facts', () => {
  it('cross whole, with moments as times and a name cleaned of paths', () => {
    const out = deskOf({})
    expect(DeskOutSchema.parse(out)).toEqual(out)
    expect(out?.branch).toEqual({
      name: 'main',
      head: 'a1b2c3d',
      dirty: 3,
      ahead: 2,
      base: 'origin/main',
    })
    expect(out).toMatchObject({ limit: 3, running: 1 })
    expect(SpendOutSchema.parse(out?.today)).toMatchObject({ usd: 4.5 })
    expect(out?.finished).toEqual([
      { task: 'sentry/pairing-words', at: '2026-10-08T11:20:00.000Z', by: 'its agent' },
    ])
    expect(out?.queue.paused).toEqual({
      by: 'you',
      at: '2026-10-08T12:00:00.000Z',
      everywhere: false,
    })
    expect(out?.clocks.map((one) => [one.id, one.kind, one.paused])).toEqual([
      ['sentry-nightly', 'schedule', false],
      ['sentry-errors', 'watch', true],
    ])
    expect(out?.clocks[1]?.turned).toEqual({ by: 'you', at: '2026-10-08T10:00:00.000Z' })
    expect(out?.clocks[1]?.last).toEqual({ at: '2026-10-08T09:40:00.000Z', failed: true })
  })

  it('that nobody knows are null, never nought', () => {
    const out = deskOf({
      desk: desk({
        branch: null,
        limit: null,
        today: null,
        week: null,
        finished: [],
        queue: { paused: null, changes: 0 },
        clocks: [clock({ next: null, last: null, turned: null })],
      }),
    })
    expect(DeskOutSchema.parse(out)).toEqual(out)
    expect(out).toMatchObject({ branch: null, limit: null, today: null, week: null, finished: [] })
    expect(out?.queue.paused).toBeNull()
    expect(out?.clocks[0]).toMatchObject({ next: null, last: null, turned: null })
    const half = deskOf({
      desk: desk({ branch: { name: 'main', head: null, dirty: null, ahead: null, base: null } }),
    })
    expect(half?.branch).toEqual({ name: 'main', head: null, dirty: null, ahead: null, base: null })
  })

  it('are null where the window has none of them, and no path is in any', () => {
    expect(deskOf({ desk: null })).toBeNull()
    expect(JSON.stringify(deskOf({}))).not.toContain(`${PRIVATE.root}/`)
  })
})

describe('what an act on a queue or a schedule assumes', () => {
  it('moves with every pause and resume, so a press over an old page is refused', () => {
    const revs = [
      queueRev({ paused: false, changes: 0 }),
      queueRev({ paused: true, changes: 1 }),
      queueRev({ paused: false, changes: 2 }),
      clockRev({ paused: false, times: 0 }),
      clockRev({ paused: true, times: 1 }),
    ]
    expect(new Set(revs).size).toBe(revs.length)
    expect(queueRev({ paused: true, changes: 2 })).toBe(queueRev({ paused: true, changes: 2 }))
  })

  it('stays a short word whatever was counted', () => {
    expect(clockRev({ paused: false, times: -4 })).toBe('s0.n0')
    expect(queueRev({ paused: true, changes: 9e9 })).toBe('q1.n99999')
  })
})

describe('a row of the queue', () => {
  it('says its place and whose approval it waits for, where the window said them', () => {
    const rows = crossed({
      queue: [
        queued({
          place: 4,
          state: { kind: 'waiting', on: ['sentry/plan'], approval: ['sentry/plan'] },
        }),
        queued({ task: 'sentry/other', state: { kind: 'waiting', on: ['sentry/plan'] } }),
      ],
    }).queue
    expect(rows[0]).toMatchObject({ place: 4, state: { approval: ['sentry/plan'] } })
    expect(rows[1]).not.toHaveProperty('place')
    expect(rows[1]?.state).not.toHaveProperty('approval')
  })
})
