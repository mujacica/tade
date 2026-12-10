import { describe, expect, it } from 'vitest'
import type { Finished } from '../src/done.ts'
import type { EventType, TadeEvent } from '../src/events.ts'
import { heldElsewhere, parseWait, waitsElsewhere } from '../src/fleet-waits.ts'
import type { StartCondition } from '../src/model.ts'
import { checkPlan, type Plan } from '../src/plan.ts'
import {
  checkWaits,
  describeQueueState,
  type Queued,
  type QueueFacts,
  queueStateOf,
  readyToStart,
} from '../src/queue.ts'

// A wait on a task of another machine, written while machine links kept that
// machine's journal here (`fleet-waits.ts`). None is kept any more: one written
// before is read and said, and holds; a new one is refused.

const NOW = Date.parse('2026-11-22T14:00:00Z')

let seq = 0
function line(
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
): TadeEvent {
  seq++
  return {
    seq,
    ts: new Date(NOW).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

function queued(task: string, start: Partial<StartCondition> = {}): Queued {
  return {
    task,
    project: task.split('/')[0] ?? '',
    parked: false,
    start: { after: [], prompt: 'do it', touches: [], ...start },
  }
}

function facts(over: { finished?: string[]; events?: TadeEvent[]; tasks?: string[] }): QueueFacts {
  const finished = new Map<string, Finished>()
  for (const task of over.finished ?? []) finished.set(task, { at: '', by: 'agent', summary: '' })
  return {
    tasks: new Map(
      (over.tasks ?? []).map((task) => [task, { state: 'queued' as const, reason: '' }]),
    ),
    finished,
    events: over.events ?? [],
    now: NOW,
  }
}

const clock = (at: number) => new Date(at).toISOString().slice(11, 16)

/** B here, written to wait on A on vps while vps's journal was kept here. */
const b = queued('api/b', { after: [{ task: 'vps:api/a', why: 'it needs the migration' }] })

describe('a wait on another machine, written before', () => {
  it('reads a machine-qualified id, and a bare one as this machine’s', () => {
    expect(parseWait('vps:api/a')).toEqual({ machine: 'vps', task: 'api/a' })
    expect(parseWait('api/a')).toEqual({ machine: null, task: 'api/a' })
    expect(parseWait('ipax.local:api/a')).toEqual({ machine: 'ipax.local', task: 'api/a' })
    expect(waitsElsewhere('vps:api/a')).toBe(true)
    expect(waitsElsewhere('api/a')).toBe(false)
  })

  it('holds, and says why in words a person can act on — never starts and never drops it', () => {
    const state = queueStateOf(b, facts({}))
    expect(state).toEqual({ kind: 'held', on: 'vps:api/a', because: heldElsewhere('vps:api/a') })
    expect(describeQueueState(state, clock)).toBe(
      'held: vps:api/a is a task on vps, which nothing here can see finish: change what it waits on, or start it anyway',
    )
    expect(readyToStart([b], facts({}), new Map())).toEqual([])
  })

  it('holds even beside a finished task of the same name here, or a task_done that names it', () => {
    const done = line('task_done', 'vps:api/a')
    const state = queueStateOf(b, facts({ finished: ['api/a'], events: [done] }))
    expect(state.kind).toBe('held')
  })

  it('a start anyway goes past it, as with any wait', () => {
    const start = line('queue_changed', 'api/b', { change: 'start' })
    expect(queueStateOf(b, facts({ events: [start] }))).toEqual({ kind: 'ready' })
  })
})

describe('writing a wait on another machine', () => {
  const base = {
    task: 'api/b',
    current: [],
    replace: false,
    tasks: new Set(['api/b', 'api/a']),
    waits: () => [],
  }

  it('is refused, a bare name, an approval and a wait for a document alike', () => {
    for (const after of [
      { task: 'vps:api/a', why: 'w' },
      { task: 'vps:a', why: 'w' },
      { task: 'vps:api/a', why: 'w', approved: true },
    ]) {
      const check = checkWaits({ ...base, after: [after] })
      expect(check.ok, after.task).toBe(false)
      if (check.ok) throw new Error('took it')
      expect(check.problems[0]).toContain('it names another machine')
    }
  })

  it('takes a wait on this machine’s own task as it always did', () => {
    expect(checkWaits({ ...base, after: [{ task: 'api/a', why: 'w' }] })).toEqual({
      ok: true,
      after: [{ task: 'api/a', why: 'w' }],
    })
  })
})

describe('a plan naming a machine', () => {
  const plan = (agents: Plan['agents']): Plan => ({ project: 'api', said: 'do it', agents })
  const agent = (name: string, over: Partial<Plan['agents'][number]> = {}) => ({
    name,
    said: 'do it',
    prompt: 'do it',
    after: [],
    touches: [],
    ...over,
  })
  const context = { workspace: () => 'checkout' as const, tasks: new Set<string>() }

  it('refuses an agent on another machine, and a wait on a task there, since work runs here only', () => {
    const check = checkPlan(
      plan([
        agent('a', { machine: 'nas' }),
        agent('b', { after: [{ agent: 'vps:api/x', why: '' }] }),
      ]),
      context,
    )
    expect(check.ok).toBe(false)
    if (check.ok) throw new Error('took it')
    expect(check.problems).toEqual(
      expect.arrayContaining([
        'a is for nas, and work runs on this machine only: leave its machine unsaid',
        "b cannot wait on vps:api/x: it names another machine, and nothing here can see another machine's work — wait only on one tade_queue or tade_status lists",
      ]),
    )
  })

  it('reads `here` as no machine', () => {
    expect(checkPlan(plan([agent('a', { machine: 'here' })]), context).ok).toBe(true)
  })
})
