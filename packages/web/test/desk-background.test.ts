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

describe('the count of background jobs, as the page says it', () => {
  it('counts what runs as the window’s strip does, each with its age, and says nothing with none', async () => {
    const { backgroundSaid } = await import('../src/assets/next/foot.js')
    const at = (ms: number) => new Date(NOW - ms).toISOString()
    const said = backgroundSaid(
      [
        { id: 'j-aaaaaa', what: 'pnpm test', kind: 'command', at: at(90_000) },
        { id: 'j-bbbbbb', what: 'Find the disk hog', kind: 'helper', at: at(4_000) },
      ],
      NOW,
    )
    expect(said?.said).toBe('⧗ 2 in background')
    expect(said?.each.map((one) => one.age)).toEqual(['1m', '4s'])
    expect(said?.tip).toContain('Find the disk hog · helper · 4s')
    // Never a nought: none running is nothing drawn.
    expect(backgroundSaid([], NOW)).toBeNull()
    expect(backgroundSaid(undefined, NOW)).toBeNull()
  })
})

describe('the sheet of background jobs', () => {
  it('lists what runs with its run against its limit and last line, then what ended with how', async () => {
    const { jobsRows } = await import('../src/assets/next/jobs-sheet.js')
    const at = (ms: number) => new Date(NOW - ms).toISOString()
    const rows = jobsRows(
      {
        background: [
          {
            id: 'j-aaaaaa',
            what: 'pnpm test',
            kind: 'command',
            at: at(360_000),
            limit: 1800,
            last: '✓ 41 passed',
          },
        ],
        backgroundEnded: [
          {
            id: 'j-bbbbbb',
            what: 'typecheck',
            kind: 'command',
            at: at(840_000),
            endedAt: at(660_000),
            how: 'finished',
            said: 'exit 2',
          },
          {
            id: 'j-cccccc',
            what: 'du',
            kind: 'command',
            at: at(3_000_000),
            endedAt: at(1_200_000),
            how: 'stopped',
            said: 'stopped: past its time limit of 30m',
          },
        ],
      },
      NOW,
    )
    expect(rows.running).toEqual([
      {
        key: 'j-aaaaaa',
        id: 'j-aaaaaa',
        what: 'pnpm test',
        meta: 'command · 6m of 30m',
        last: '✓ 41 passed',
        tone: 'work',
        stop: true,
      },
    ])
    expect(
      rows.ended.map((one: { meta: string; tone: string; stop: boolean }) => [
        one.meta,
        one.tone,
        one.stop,
      ]),
    ).toEqual([
      ['command · failed · exit 2 · ran 3m', 'fail', false],
      ['command · stopped · past its time limit of 30m · ran 30m', 'need', false],
    ])
  })
})
