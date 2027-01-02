import { describe, expect, it } from 'vitest'
import { MAX_FRAME } from '../src/frames.ts'
import {
  elsewhereOfReport,
  elsewhereOrder,
  fitGlance,
  type Glance,
  type GlanceCheck,
  type GlanceDocument,
  type GlanceElsewhere,
  type GlanceLimit,
  type GlancePlace,
  type GlanceQueued,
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

const checkRow = (n: number): GlanceCheck => ({
  id: `check-${n}`,
  kind: n === 0 ? 'hook' : n === 1 ? 'related' : 'ci',
  title: `What check ${n} checks`.padEnd(160, '.'),
  state: 'passed',
  required: n !== 1,
  skip: null,
  at: '2026-12-27T09:00:00.000Z',
  seconds: 4,
  carried: false,
})

const there = (n: number): GlanceElsewhere => ({
  ...task(n),
  task: `vrolta/task-${n}`,
  project: 'vrolta',
  vitals: undefined,
  machine: 'ipax',
  movedAt: new Date(Date.parse('2026-12-27T09:00:00Z') - n * 60_000).toISOString(),
})

describe('a glance’s machine, check rows and other places’ tasks', () => {
  const withRows: Glance = {
    ...glance(3, 0),
    tasks: glance(3, 0).tasks.map((one) => ({
      ...one,
      machine: 'here',
      checkRows: [checkRow(0), checkRow(1), checkRow(2)],
    })),
    elsewhere: [there(0)],
    elsewhereMore: 0,
  }
  const none = { asks: false, documents: false, vitals: false }

  it('go only to a device whose hello reads each, and the rest of it is as it was', () => {
    const older = glanceFor(withRows, none)
    expect(older).not.toHaveProperty('elsewhere')
    expect(older).not.toHaveProperty('elsewhereMore')
    expect(older.tasks.every((one) => !('machine' in one) && !('checkRows' in one))).toBe(true)
    expect(older.tasks).toEqual(glanceFor(glance(3, 0), none).tasks)
    const machine = glanceFor(withRows, { ...none, machine: true })
    expect(machine.tasks.every((one) => one.machine === 'here' && !('checkRows' in one))).toBe(true)
    expect(machine.elsewhere?.[0]?.machine).toBe('ipax')
    const rows = glanceFor(withRows, { ...none, checkRows: true })
    expect(rows).not.toHaveProperty('elsewhere')
    expect(rows.tasks[0]?.checkRows).toHaveLength(3)
    expect(rows.tasks[0]).not.toHaveProperty('machine')
    expect(GlanceSchema.parse(machine)).toEqual(machine)
  })

  it('fit a frame: check rows after vitals, other places’ rows before anything of its own waiting, each counted', () => {
    const crowded: Glance = {
      ...glance(150, 40),
      tasks: glance(150, 40).tasks.map((one) => ({
        ...one,
        machine: 'here',
        checkRows: Array.from({ length: 6 }, (_, n) => checkRow(n)),
      })),
      elsewhere: Array.from({ length: 200 }, (_, n) => there(n)),
      elsewhereMore: 3,
    }
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect((out.elsewhere ?? []).length + (out.elsewhereMore ?? 0)).toBe(203)
    // Every other machine's row goes before a document of this one does.
    if ((out.documentsMore ?? 0) > 0) expect(out.elsewhere).toEqual([])
    // A row keeps the rollup when its check rows go.
    expect(out.tasks.every((one) => one.checks === 'unknown')).toBe(true)
    expect(GlanceSchema.parse(out)).toEqual(out)
    // With only check rows not fitting, the rows wanted most keep theirs and every row is kept.
    const rowsOnly: Glance = {
      ...glance(150, 0),
      tasks: glance(150, 0).tasks.map(({ vitals: _v, ...one }) => ({
        ...one,
        checkRows: Array.from({ length: 6 }, (_, n) => checkRow(n)),
      })),
    }
    expect(size(rowsOnly)).toBeGreaterThan(ROOM)
    const few = fitGlance(rowsOnly, ROOM)
    expect(size(few)).toBeLessThanOrEqual(ROOM)
    expect(few.tasks).toHaveLength(150)
    expect(few.tasks[0]?.checkRows).toHaveLength(6)
    expect(few.tasks.at(-1)?.checkRows).toBeUndefined()
  })

  it('say a linked laptop’s report as a partial row: what it cannot say absent, never false', () => {
    const row = elsewhereOfReport('dev-laptop', 'shop', {
      task: 'shop/a',
      title: 'Fix the cart',
      mark: 'needs-you',
      reason: 'a command waits on your yes',
      movedAt: '2026-12-16T09:12:00.000Z',
      rev: 'r1',
      parked: false,
    })
    expect(row).toMatchObject({
      machine: 'dev-laptop',
      partial: true,
      wantsYou: true,
      checks: 'unknown',
      rev: 'r1',
    })
    expect(row).not.toHaveProperty('question')
    expect(row).not.toHaveProperty('stalled')
    expect(row).not.toHaveProperty('approval')
    const asked = elsewhereOfReport('dev-laptop', 'shop', {
      ...row,
      rev: null,
      approval: { id: 'a1', tool: 'bash', command: 'ls', notShown: 0 },
    })
    expect(asked.approval).toMatchObject({ id: 'a1', since: '2026-12-16T09:12:00.000Z' })
    expect(asked.rev).toBeNull()
    expect(GlanceSchema.parse({ ...glance(0, 0), elsewhere: [row, asked] }).elsewhere).toEqual([
      row,
      asked,
    ])
  })

  it('put what asks the person first, then what failed, then the newest moved', () => {
    const quiet = { ...there(1), wantsYou: false, question: false, approval: null }
    const failed = { ...there(5), wantsYou: false, mark: 'failed' as const }
    const asks = { ...there(9), wantsYou: true }
    expect(elsewhereOrder([quiet, failed, asks]).map((one) => one.task)).toEqual([
      asks.task,
      failed.task,
      quiet.task,
    ])
  })
})

describe('what the Inbox says of each row on a glance', () => {
  const said: Glance = {
    ...glance(2, 1),
    tasks: glance(2, 0).tasks.map((one) => ({ ...one, says: 'turn ended on a question' })),
    documents: glance(0, 1).documents?.map((one) => ({ ...one, says: 'Which way: A or B?' })),
  }
  const none = { asks: true, documents: true, vitals: true }

  it('goes only to a device whose hello reads it, and the rest of it is as it was', () => {
    const older = glanceFor(said, none)
    expect(older.tasks.every((one) => !('says' in one))).toBe(true)
    expect(older.documents?.every((one) => !('says' in one))).toBe(true)
    expect(older).toEqual(glanceFor(glance(2, 1), none))
    const newer = glanceFor(said, { ...none, inboxSays: true })
    expect(newer.tasks.map((one) => one.says)).toEqual([
      'turn ended on a question',
      'turn ended on a question',
    ])
    expect(newer.documents?.[0]?.says).toBe('Which way: A or B?')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('fits a frame: off every row before anything waiting goes, and kept where it fits', () => {
    expect(fitGlance(said, ROOM)).toEqual(said)
    const crowded: Glance = {
      ...glance(150, 0),
      tasks: glance(150, 0).tasks.map(({ vitals: _v, ...one }) => ({
        ...one,
        says: 'x'.repeat(300),
      })),
    }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(out.tasks).toHaveLength(150)
    expect(out.tasks.every((one) => one.says === undefined)).toBe(true)
  })
})

describe('what each option of a question changes on a glance', () => {
  const asked = {
    id: 'q1',
    question: 'Commit on their own?',
    options: ['Yes', 'No'],
    recommended: 0,
    project: '',
    task: null,
    since: null,
  }
  const sets = [
    {
      was: 'open:0a1b2c3d',
      changes: [{ path: 'agents.commit', says: 'Commit: ask → auto', reach: 'every new agent' }],
    },
    { was: 'open', changes: [] },
  ]
  const with_: Glance = { ...glance(1, 0), asked: [{ ...asked, sets }], askedMore: 0 }
  const none = { asks: true, documents: true, vitals: true }

  it('goes only to a device whose hello reads it, and the question is as it was to any other', () => {
    const older = glanceFor(with_, none)
    expect(older.asked).toEqual([asked])
    const newer = glanceFor(with_, { ...none, asksSets: true })
    expect(newer.asked?.[0]?.sets).toEqual(sets)
    expect(GlanceSchema.parse(newer)).toEqual(newer)
    // A device that reads no questions reads none of their changes either.
    expect(glanceFor(with_, { ...none, asks: false, asksSets: true })).not.toHaveProperty('asked')
  })
})

describe('a queued task’s page on a glance', () => {
  const queued = (
    n: number,
    facts: { madeAt?: number; persona?: string } = {
      madeAt: 1_798_624_800_000,
      persona: 'implementer',
    },
  ): GlanceQueued => ({
    task: `demo/queued-${n}`,
    project: 'demo',
    state: { kind: 'ready' },
    order: null,
    place: n,
    waitsOn: [],
    page: { ...facts, finished: [], needs: [], notBefore: null, rev: `q${n}` },
  })
  const reads = { asks: false, documents: false, vitals: false }

  it('carries when it was made and as whom only behind queuedPages, and leaves both out where absent', () => {
    const whole: Glance = { ...glance(0, 0), queue: [queued(0), queued(1, {})] }
    const older = glanceFor(whole, reads)
    expect(older.queue.every((one) => one.page === undefined)).toBe(true)
    const newer = glanceFor(whole, { ...reads, queuedPages: true })
    expect(newer.queue).toEqual(whole.queue)
    expect(newer.queue[0]?.page).toMatchObject({
      madeAt: 1_798_624_800_000,
      persona: 'implementer',
    })
    expect(newer.queue[1]?.page).toBeDefined()
    expect(newer.queue[1]?.page).not.toHaveProperty('madeAt')
    expect(newer.queue[1]?.page).not.toHaveProperty('persona')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('still trims a crowded glance and counts every queued row it leaves out', () => {
    const crowded: Glance = {
      ...glance(0, 0),
      queue: Array.from({ length: 500 }, (_, n) => queued(n)),
    }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(out.queue.length).toBeLessThan(500)
    expect(out.queueMore).toBe(500 - out.queue.length)
    expect(out.queue[0]?.task).toBe('demo/queued-0')
    expect(GlanceSchema.parse(out)).toEqual(out)
  })
})

describe('what was said when a task finished, on a glance', () => {
  const SAID = 'Refunds are charged once now. '.repeat(20)
  const finished = (n: number): GlanceTask => ({ ...task(n), mark: 'done', finishSaid: SAID })
  const without = (one: Glance): Glance => ({
    ...one,
    tasks: one.tasks.map(({ finishSaid: _said, ...rest }) => rest),
  })
  const reads = { asks: false, documents: false, vitals: true }

  it('goes only to a device whose hello says finishSaid, and is absent where nothing was said', () => {
    expect(SAID).toHaveLength(600)
    const whole: Glance = { ...glance(0, 0), tasks: [finished(0), task(1)] }
    expect(glanceFor(whole, reads)).toEqual(glanceFor(without(whole), reads))
    const newer = glanceFor(whole, { ...reads, finishSaid: true })
    expect(newer.tasks[0]?.finishSaid).toBe(SAID)
    expect(newer.tasks[1]).not.toHaveProperty('finishSaid')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('goes first from a crowded glance, from the last rows, before a task’s vitals or a row', () => {
    const tasks = Array.from({ length: 80 }, (_, n) => finished(n))
    const crowded: Glance = { ...glance(0, 0), tasks }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    expect(size(without(crowded))).toBeLessThan(ROOM)
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(without(out)).toEqual(without(crowded))
    const carrying = out.tasks.filter((one) => one.finishSaid !== undefined)
    expect(carrying.length).toBeGreaterThan(0)
    expect(carrying).toEqual(tasks.slice(0, carrying.length))
  })

  it('leaves a glance too big without it cut exactly as it was before any task carried one', () => {
    const crowded: Glance = {
      ...glance(0, 0),
      tasks: Array.from({ length: 400 }, (_, n) => finished(n)),
    }
    expect(size(without(crowded))).toBeGreaterThan(ROOM)
    expect(fitGlance(crowded, ROOM)).toEqual(fitGlance(without(crowded), ROOM))
  })
})

describe('who started a task, on a glance', () => {
  const started = (n: number): GlanceTask => ({
    ...task(n),
    origin: { kind: 'agent', name: `demo/${'found-by-'.repeat(30)}${n}` },
  })
  const without = (one: Glance): Glance => ({
    ...one,
    tasks: one.tasks.map(({ origin: _by, finishSaid: _said, ...rest }) => rest),
  })
  const reads = { asks: false, documents: false, vitals: true }

  it('goes only to a device whose hello says origin, and is absent where it was not said', () => {
    const whole: Glance = { ...glance(0, 0), tasks: [started(0), task(1)] }
    expect(glanceFor(whole, reads)).toEqual(glanceFor(without(whole), reads))
    const newer = glanceFor(whole, { ...reads, origin: true })
    expect(newer.tasks[0]?.origin).toEqual(started(0).origin)
    expect(newer.tasks[1]).not.toHaveProperty('origin')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('stays while what tasks said as they finished can go instead', () => {
    const tasks = Array.from({ length: 60 }, (_, n) => ({
      ...started(n),
      finishSaid: 'x'.repeat(600),
    }))
    const crowded: Glance = { ...glance(0, 0), tasks }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(out.tasks.map((one) => one.origin)).toEqual(tasks.map((one) => one.origin))
  })

  it('goes from the last rows before anything a glance carried before it', () => {
    const tasks = Array.from({ length: 100 }, (_, n) => started(n))
    const crowded: Glance = { ...glance(0, 0), tasks }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    expect(size(without(crowded))).toBeLessThan(ROOM)
    const out = fitGlance(crowded, ROOM)
    expect(size(out)).toBeLessThanOrEqual(ROOM)
    expect(without(out)).toEqual(without(crowded))
    const carrying = out.tasks.filter((one) => one.origin !== undefined)
    expect(carrying.length).toBeGreaterThan(0)
    expect(carrying).toEqual(tasks.slice(0, carrying.length))
  })

  it('leaves a glance too big without it cut exactly as it was before any task carried one', () => {
    const crowded: Glance = {
      ...glance(0, 0),
      tasks: Array.from({ length: 400 }, (_, n) => started(n)),
    }
    expect(size(without(crowded))).toBeGreaterThan(ROOM)
    expect(fitGlance(crowded, ROOM)).toEqual(fitGlance(without(crowded), ROOM))
  })
})

describe('what a started task had waited on, on a glance', () => {
  const waited = (n: number): GlanceTask => ({
    ...task(n),
    waitsOn: [{ task: 'app/schema', why: 'it reads the new columns '.repeat(8) }],
  })
  const without = (one: Glance): Glance => ({
    ...one,
    tasks: one.tasks.map(({ waitsOn: _on, ...rest }) => rest),
  })
  const reads = { asks: false, documents: false, vitals: true }

  it('goes only to a device whose hello says taskWaits, and is absent where it waited on nothing', () => {
    const whole: Glance = { ...glance(0, 0), tasks: [waited(0), task(1)] }
    expect(glanceFor(whole, reads)).toEqual(glanceFor(without(whole), reads))
    const newer = glanceFor(whole, { ...reads, taskWaits: true })
    expect(newer.tasks[0]?.waitsOn).toEqual(waited(0).waitsOn)
    expect(newer.tasks[1]).not.toHaveProperty('waitsOn')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('gives up the waits before any row of a frame too big for them', () => {
    const crowded: Glance = {
      ...glance(0, 0),
      tasks: Array.from({ length: 400 }, (_, n) => waited(n)),
    }
    expect(size(crowded)).toBeGreaterThan(ROOM)
    expect(fitGlance(crowded, ROOM).tasks).toHaveLength(
      fitGlance(without(crowded), ROOM).tasks.length,
    )
  })
})

describe('when a task was made, on a glance', () => {
  const made = (n: number): GlanceTask => ({
    ...task(n),
    createdAt: new Date(Date.UTC(2026, 11, 31, 8, 0, n)).toISOString(),
  })
  const without = (one: Glance): Glance => ({
    ...one,
    tasks: one.tasks.map(({ createdAt: _at, ...rest }) => rest),
  })
  const reads = { asks: false, documents: false, vitals: true }

  it('goes only to a device whose hello says createdAt, and is absent where it was not said', () => {
    const whole: Glance = { ...glance(0, 0), tasks: [made(0), task(1)] }
    expect(glanceFor(whole, reads)).toEqual(glanceFor(without(whole), reads))
    const newer = glanceFor(whole, { ...reads, createdAt: true })
    expect(newer.tasks[0]?.createdAt).toBe(made(0).createdAt)
    expect(newer.tasks[1]).not.toHaveProperty('createdAt')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })

  it('leaves a glance too big without it cut exactly as it was before any task carried one', () => {
    const crowded: Glance = {
      ...glance(0, 0),
      tasks: Array.from({ length: 400 }, (_, n) => made(n)),
    }
    expect(size(without(crowded))).toBeGreaterThan(ROOM)
    expect(fitGlance(crowded, ROOM)).toEqual(fitGlance(without(crowded), ROOM))
  })
})

describe('the document a waiting row is about, on a glance', () => {
  const row = {
    key: 'asked:q1',
    rev: '4',
    kind: 'asked' as const,
    sort: 'item' as const,
    group: 'asks' as const,
    owner: 'person' as const,
    project: 'demo',
    task: 'demo/plan',
    doc: null,
    since: null,
    says: 'Which of the two?',
    options: ['A', 'B'],
    recommended: 0,
    asked: 'q1',
    answers: ['A', 'B'],
    brief: null,
    seen: false,
    handed: null,
    back: false,
    later: null,
    returned: false,
  }
  const about = { task: 'demo/plan', name: 'plan.md' }
  const said: Glance = { ...glance(1, 0), waiting: [{ ...row, about }], waitingMore: 0 }
  const reads = { asks: true, documents: true, vitals: true, inbox: true }

  it('goes only to a device whose hello reads it, and the row is as it was to any other', () => {
    expect(glanceFor(said, reads).waiting).toEqual([row])
    const newer = glanceFor(said, { ...reads, about: true })
    expect(newer.waiting?.[0]?.about).toEqual(about)
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })
})

describe('what an Inbox row asks apart from its other words, on a glance', () => {
  const row = {
    key: 'asked:q1',
    rev: '4',
    kind: 'asked' as const,
    sort: 'item' as const,
    group: 'asks' as const,
    owner: 'person' as const,
    project: 'demo',
    task: 'demo/plan',
    doc: null,
    since: null,
    says: 'Which of the two?',
    options: ['A', 'B'],
    recommended: 0,
    asked: 'q1',
    answers: ['A', 'B'],
    brief: null,
    seen: false,
    handed: null,
    back: false,
    later: null,
    returned: false,
  }
  const parts = { asks: 'Which one?', more: 'Three are drawn.', title: 'The mock' }
  const said: Glance = { ...glance(1, 0), waiting: [{ ...row, ...parts }], waitingMore: 0 }
  const reads = { asks: true, documents: true, vitals: true, inbox: true }

  it('goes only to a device whose hello says waitingParts, and the row is as it was to any other', () => {
    expect(glanceFor(said, reads).waiting).toEqual([row])
    const newer = glanceFor(said, { ...reads, waitingParts: true })
    expect(newer.waiting?.[0]).toMatchObject(parts)
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })
})

describe('what a gate is doing with a task, on a glance', () => {
  const gate = ['done-gate · taking pictures', 'taking pictures']
  const whole: Glance = { ...glance(0, 0), tasks: [{ ...task(0), gate }, task(1)] }
  const reads = { asks: false, documents: false, vitals: true }

  it('goes only to a device whose hello says gateLooks, and is absent where no gate holds it', () => {
    for (const one of glanceFor(whole, reads).tasks) expect(one).not.toHaveProperty('gate')
    const newer = glanceFor(whole, { ...reads, gateLooks: true })
    expect(newer.tasks[0]?.gate).toEqual(gate)
    expect(newer.tasks[1]).not.toHaveProperty('gate')
    expect(GlanceSchema.parse(newer)).toEqual(newer)
  })
})
