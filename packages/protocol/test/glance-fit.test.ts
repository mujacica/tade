import { describe, expect, it } from 'vitest'
import { MAX_FRAME } from '../src/frames.ts'
import {
  fitGlance,
  type Glance,
  type GlanceDocument,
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
