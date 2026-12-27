import { describe, expect, it } from 'vitest'
import { MAX_FRAME } from '../src/frames.ts'
import {
  fitGlance,
  type Glance,
  type GlanceDocument,
  type GlanceLimit,
  type GlancePlace,
  Glance as GlanceSchema,
  type GlanceTask,
  glanceFor,
} from '../src/glance.ts'

// A glance's two newer halves — the documents waiting on the person and what
// each agent runs on — inside the frame a glance has always had: what an older
// device would read as malformed goes only to one whose hello reads it, and
// what does not fit goes first and is counted, never dropped in silence.

const ROOM = MAX_FRAME - 1024
const size = (one: Glance) => new TextEncoder().encode(JSON.stringify(one)).length

const task = (n: number): GlanceTask => ({
  task: `demo/task-${n}`,
  project: 'demo',
  title: `Task number ${n} with a title long enough to matter`.padEnd(120, '.'),
  mark: 'working',
  reason: 'its agent is working',
  wantsYou: false,
  question: false,
  stalled: false,
  parked: false,
  checks: 'unknown',
  approval: null,
  asked: null,
  movedAt: '2026-12-27T09:00:00.000Z',
  rev: `r${n}`,
  vitals: {
    model: 'claude-opus-5-5',
    thinking: 'high',
    context: { tokens: 40_000, percent: 20 },
    tokens: { input: 120_000, output: 30_000 },
  },
})

const document = (n: number): GlanceDocument => ({
  task: `demo/plan-${n}`,
  project: 'demo',
  name: 'plan.md',
  title: `The plan for part ${n}`,
  asked: 'Which of the three ways: A, B or C?'.padEnd(300, '.'),
  bytes: 4096,
  at: new Date(Date.parse('2026-12-27T09:00:00Z') - n * 60_000).toISOString(),
  rev: `d${n}.u`,
})

const glance = (tasks: number, documents: number): Glance => ({
  projects: [],
  projectsMore: 0,
  tasks: Array.from({ length: tasks }, (_, n) => task(n)),
  tasksMore: 0,
  queue: [],
  queueMore: 0,
  documents: Array.from({ length: documents }, (_, n) => document(n)),
  documentsMore: 0,
})

describe('a glance’s documents and vitals', () => {
  it('go only to a device whose hello reads each, and the rest of it is as it was', () => {
    const whole = glance(3, 2)
    const older = glanceFor(whole, { asks: false, documents: false, vitals: false })
    expect(older).not.toHaveProperty('documents')
    expect(older).not.toHaveProperty('documentsMore')
    expect(older.tasks.every((one) => !('vitals' in one))).toBe(true)
    expect(older.tasks.map((one) => one.rev)).toEqual(['r0', 'r1', 'r2'])
    const newer = glanceFor(whole, { asks: true, documents: true, vitals: true })
    expect(newer).toEqual(whole)
    expect(GlanceSchema.parse(newer)).toEqual(whole)
  })

  it('fit a frame: vitals off the least-wanted rows first, then the oldest documents, each counted', () => {
    // Few enough rows that the vitals alone are what does not fit.
    const vitalsOnly = glance(150, 0)
    expect(size(vitalsOnly)).toBeGreaterThan(ROOM)
    const fitted = fitGlance(vitalsOnly, ROOM)
    expect(size(fitted)).toBeLessThanOrEqual(ROOM)
    expect(fitted.tasks).toHaveLength(150)
    expect(fitted.tasksMore).toBe(0)
    // The rows wanted most keep theirs.
    expect(fitted.tasks[0]?.vitals).toBeDefined()
    expect(fitted.tasks.at(-1)?.vitals).toBeUndefined()

    // With documents too: every vitals goes before a document does, and a document before a row.
    const both = glance(150, 100)
    const out = fitGlance(both, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(out.tasks.every((one) => one.vitals === undefined)).toBe(true)
    expect(out.tasks).toHaveLength(150)
    expect((out.documents ?? []).length + (out.documentsMore ?? 0)).toBe(100)
    expect(out.documentsMore).toBeGreaterThan(0)
    // The newest documents are the ones kept.
    expect(out.documents?.[0]?.rev).toBe('d0.u')
    expect(GlanceSchema.parse(out)).toEqual(out)
  })

  it('leave a glance that fits as it came', () => {
    const small = glance(3, 2)
    expect(fitGlance(small, ROOM)).toEqual(small)
  })
})

const place = (n: number): GlancePlace => ({
  id: n === 0 ? 'here' : `machine-${n}`,
  name: n === 0 ? 'This laptop' : `machine ${n}`.padEnd(80, '.'),
  kind: n === 0 ? 'this' : 'server',
  link: n === 0 ? 'live' : 'stale',
  asOf: n === 0 ? null : '2026-12-27T09:00:00.000Z',
  said: n === 0 ? null : 'linking: drawn from what it last said'.padEnd(300, '.'),
  wantsYou: n === 0 ? 2 : null,
  working: n === 0 ? 1 : null,
})

const limit = (n: number): GlanceLimit => ({
  id: `claude-code/${n}`,
  harness: 'claude-code',
  account: `account ${n}`,
  pays: 'plan',
  windows: [
    { label: '5h', used: 42, resetsAt: '2026-12-27T15:00:00.000Z' },
    { label: '7d', used: 12, resetsAt: '2027-01-02T00:00:00.000Z' },
  ],
  at: '2026-12-27T10:00:00.000Z',
  cannotTell: null,
  remembered: false,
  reset: [],
})

describe('a glance’s places, plan limits and spend', () => {
  const machine: Glance = {
    ...glance(3, 0),
    places: [place(0), place(1)],
    placesMore: 0,
    limits: [limit(0)],
    limitsMore: 0,
    spend: {
      since: '2026-12-27T00:00:00.000Z',
      usd: null,
      mark: '',
      floor: false,
      tokens: 0,
      tokensOnPlan: 0,
    },
  }
  const none = { asks: false, documents: false, vitals: false }

  it('go only to a device whose hello reads each, and the rest of it is as it was', () => {
    const older = glanceFor(machine, none)
    for (const field of ['places', 'placesMore', 'limits', 'limitsMore', 'spend'])
      expect(older).not.toHaveProperty(field)
    expect(older.tasks).toEqual(glanceFor(glance(3, 0), none).tasks)
    const newer = glanceFor(machine, { ...none, places: true, limits: true, spend: true })
    expect(newer.places).toEqual(machine.places)
    expect(newer.limits).toEqual(machine.limits)
    // Unknown money crosses as null, never as nought.
    expect(newer.spend?.usd).toBeNull()
    expect(GlanceSchema.parse(newer)).toEqual(newer)
    // Each on its own.
    const pill = glanceFor(machine, { ...none, places: true })
    expect(pill).toHaveProperty('places')
    expect(pill).not.toHaveProperty('limits')
    expect(pill).not.toHaveProperty('spend')
  })

  it('fit a frame: limits, then places, after vitals and before anything waiting, each counted', () => {
    const crowded: Glance = {
      ...glance(150, 40),
      places: Array.from({ length: 64 }, (_, n) => place(n)),
      placesMore: 0,
      limits: Array.from({ length: 32 }, (_, n) => limit(n)),
      limitsMore: 0,
    }
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect((out.limits ?? []).length + (out.limitsMore ?? 0)).toBe(32)
    expect((out.places ?? []).length + (out.placesMore ?? 0)).toBe(64)
    // The machine answering is never cut: the pill counts from it.
    expect(out.places?.[0]?.id).toBe('here')
    // Every limit goes before a document does.
    if ((out.documentsMore ?? 0) > 0) expect(out.limits).toEqual([])
    expect(GlanceSchema.parse(out)).toEqual(out)
  })

  it('leave a glance that fits as it came', () => {
    expect(fitGlance(machine, ROOM)).toEqual(machine)
  })
})
