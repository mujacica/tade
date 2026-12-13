import { describe, expect, it } from 'vitest'
import type { Finished } from '../src/done.ts'
import type { TadeEvent } from '../src/events.ts'
import type { TaskState } from '../src/model.ts'
import type { Queued } from '../src/queue.ts'
import {
  QUIET_QUEUE_MS,
  SLOTS_IDLE_MS,
  type StallFacts,
  type Stalls,
  stallFor,
  stallLine,
  stallStep,
  stallsOf,
  stallsToTell,
  UNPUSHED_MS,
} from '../src/stalls.ts'

// Work that stopped moving: the four questions, as the server that sat
// sixteen hours unsaid would have asked them, and each said once.

const HOUR = 3_600_000
const T = Date.UTC(2026, 11, 13, 12)
const iso = (at: number) => new Date(at).toISOString()

let seq = 0
function line(type: string, task: string | null, at: number, detail = {}): TadeEvent {
  return {
    seq: ++seq,
    ts: iso(at),
    type: type as TadeEvent['type'],
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

function queued(task: string, after: string[] = [], parked = false): Queued {
  return {
    task,
    project: task.split('/')[0] ?? task,
    parked,
    start: {
      after: after.map((dep) => ({ task: dep, why: 'needs it' })),
      prompt: 'do it',
      touches: [],
    },
  }
}

/** A world: queued work, what each task is, what the journal says, and the rest as given. */
function facts(over: {
  queued?: Queued[]
  states?: Record<string, TaskState>
  finished?: Record<string, number>
  events?: TadeEvent[]
  limits?: Record<string, number>
  running?: string[]
  turns?: Record<string, { turn: string; quietSince: number }>
  rules?: StallFacts['rules']
  created?: Record<string, number>
  unpushed?: StallFacts['unpushed']
}): StallFacts {
  const finished = new Map<string, Finished>(
    Object.entries(over.finished ?? {}).map(([task, at]) => [
      task,
      { at: iso(at), by: 'agent', summary: '' },
    ]),
  )
  return {
    queued: over.queued ?? [],
    queue: {
      tasks: new Map(
        Object.entries(over.states ?? {}).map(([task, state]) => [task, { state, reason: '' }]),
      ),
      finished,
      events: over.events ?? [],
      now: 0,
    },
    limits: new Map(Object.entries(over.limits ?? {})),
    running: over.running ?? [],
    turns: new Map(Object.entries(over.turns ?? {})),
    rules: over.rules ?? new Map(),
    created: new Map(Object.entries(over.created ?? {})),
    ...(over.unpushed ? { unpushed: over.unpushed } : {}),
  }
}

/** The kinds and keys a look found. */
const keys = (look: Stalls) => look.found.map((one) => one.key)

describe('a queue that has stopped', () => {
  const world = (quietFor: number) =>
    facts({
      queued: [queued('shop/later', ['shop/first']), queued('shop/ready')],
      states: { 'shop/first': 'working' },
      events: [line('queue_started', 'shop/first', T - quietFor)],
      created: { 'shop/later': T - 20 * HOUR, 'shop/ready': T - 20 * HOUR },
    })

  it('is said once nothing has started or finished there for longer than it may', () => {
    expect(keys(stallsOf(world(QUIET_QUEUE_MS), T))).toEqual([])
    const look = stallsOf(world(QUIET_QUEUE_MS + 1), T)
    expect(keys(look)).toEqual(['queue_stalled:shop'])
    const [stall] = look.found
    expect(stall?.tasks).toEqual(['shop/later', 'shop/ready'])
    expect(stall?.says).toContain('Nothing has started or finished in shop for 4 hours')
    expect(stall?.says).toContain('shop/later waits on shop/first')
    expect(stall?.says).toContain('shop/ready is ready to start')
  })

  it('counts a finish, a box starting and an agent ending a turn as the queue moving', () => {
    const quiet = T - 10 * HOUR
    const base = {
      queued: [queued('shop/later', ['shop/first'])],
      states: { 'shop/first': 'working' as const },
      created: { 'shop/later': quiet },
    }
    expect(keys(stallsOf(facts(base), T))).toEqual(['queue_stalled:shop'])
    expect(keys(stallsOf(facts({ ...base, finished: { 'shop/x': T - HOUR } }), T))).toEqual([])
    const box = line('box_started', 'shop/x', T - HOUR)
    expect(keys(stallsOf(facts({ ...base, events: [box] }), T))).toEqual([])
    const turn = { 'shop/x': { turn: 'idle', quietSince: T - HOUR } }
    expect(keys(stallsOf(facts({ ...base, turns: turn }), T))).toEqual([])
  })

  it('measures from when the work was made, and says nothing it cannot measure', () => {
    const states = { 'shop/first': 'working' as const }
    const queue = [queued('shop/later', ['shop/first'])]
    const fresh = facts({ queued: queue, states, created: { 'shop/later': T - HOUR } })
    expect(keys(stallsOf(fresh, T))).toEqual([])
    const old = facts({ queued: queue, states, created: { 'shop/later': T - 5 * HOUR } })
    expect(keys(stallsOf(old, T))).toEqual(['queue_stalled:shop'])
    // No line and no birth: not a queue quiet for ever, a queue nobody can place.
    expect(keys(stallsOf(facts({ queued: queue, states }), T))).toEqual([])
  })

  it('is not work somebody set aside, paused or put off till later', () => {
    const later: Queued = {
      ...queued('shop/later'),
      start: { after: [], prompt: 'do it', touches: [], at: iso(T + HOUR) },
    }
    const quiet = facts({
      queued: [queued('shop/parked', [], true), later],
      created: { 'shop/parked': T - 20 * HOUR, 'shop/later': T - 20 * HOUR },
    })
    expect(keys(stallsOf(quiet, T))).toEqual([])
  })
})

describe('slots held by agents that are waiting on somebody', () => {
  const world = (quietSince: number, turn = 'idle') =>
    facts({
      queued: [queued('shop/next')],
      limits: { shop: 2 },
      running: ['shop/asked', 'shop/done-ish', 'other/x'],
      turns: {
        'shop/asked': { turn, quietSince },
        'shop/done-ish': { turn: 'idle', quietSince: T - 3 * HOUR },
      },
      created: { 'shop/next': T - 10 * 60_000 },
    })

  it('is said once every slot is held by an agent off its turn for longer than it may be', () => {
    expect(keys(stallsOf(world(T - SLOTS_IDLE_MS), T))).toEqual([])
    const look = stallsOf(world(T - SLOTS_IDLE_MS - 1), T)
    expect(keys(look)).toEqual(['slots_held_idle:shop'])
    expect(look.found[0]?.tasks).toEqual(['shop/asked', 'shop/done-ish', 'shop/next'])
    expect(look.found[0]?.says).toContain("Every one of shop's 2 slots (max_parallel 2)")
    expect(look.found[0]?.says).toContain('the longest for 3 hours')
    expect(look.found[0]?.says).toContain('shop/next is ready to start')
  })

  it('is not an agent on a turn, or one whose turn the journal cannot place', () => {
    expect(keys(stallsOf(world(T - 5 * HOUR, 'running'), T))).toEqual([])
    expect(keys(stallsOf(world(T - 5 * HOUR, 'unknown'), T))).toEqual([])
  })

  it('is not a slot free, a finished agent, or nothing ready behind them', () => {
    const free = { ...world(T - 5 * HOUR), running: ['shop/asked'] }
    expect(keys(stallsOf(free, T))).toEqual([])
    const done = world(T - 5 * HOUR)
    const finished = facts({
      queued: [queued('shop/next')],
      limits: { shop: 2 },
      running: [...done.running],
      turns: Object.fromEntries(done.turns),
      finished: { 'shop/done-ish': T - HOUR },
    })
    expect(keys(stallsOf(finished, T)).includes('slots_held_idle:shop')).toBe(false)
    const nothing = { ...world(T - 5 * HOUR), queued: [queued('shop/next', ['shop/asked'])] }
    expect(keys(stallsOf(nothing, T))).toEqual([])
  })
})

describe('waits that can never end', () => {
  it('is queued work waiting, directly or through others, on a parked task', () => {
    const world = facts({
      queued: [
        queued('shop/a', ['shop/held']),
        queued('shop/b', ['shop/a']),
        queued('shop/c', ['shop/b']),
        queued('shop/free', ['shop/working']),
      ],
      states: { 'shop/held': 'parked', 'shop/working': 'working' },
    })
    const look = stallsOf(world, T)
    expect(keys(look)).toEqual(['waits_never_end:shop/held'])
    // shop/a waits on it directly, so the queue holds it and its hold says so:
    // this finding is for the work no hold names.
    expect(look.found[0]?.tasks).toEqual(['shop/held', 'shop/b', 'shop/c'])
    expect(look.found[0]?.says).toContain(
      '2 queued tasks wait, directly or through others, on shop/held, which is parked',
    )
    expect(look.found[0]?.says).toContain('Pick shop/held up again')
  })

  it('leaves work the queue holds on a parked task to its hold, so it is told once', () => {
    // Seventeen pieces waiting directly on one parked task, as on ipax: each
    // is held, each hold is told, and nothing is told about them a second time.
    const direct = Array.from({ length: 17 }, (_, i) => queued(`shop/w${i}`, ['shop/held']))
    expect(keys(stallsOf(facts({ queued: direct, states: { 'shop/held': 'parked' } }), T))).toEqual(
      [],
    )
    // A wait somebody chose to keep before the task was parked holds nothing,
    // so no hold says it, and this does.
    const kept = facts({
      queued: [queued('shop/a', ['shop/held'])],
      states: { 'shop/held': 'parked' },
      events: [line('queue_changed', 'shop/a', T - HOUR, { change: 'wait' })],
    })
    expect(stallsOf(kept, T).found.map((one) => one.tasks)).toEqual([['shop/held', 'shop/a']])
  })

  it('is queued parked work in the middle of a chain, and never work that is itself set aside', () => {
    const world = facts({
      queued: [
        queued('shop/mid', [], true),
        queued('shop/end', ['shop/mid']),
        queued('shop/last', ['shop/end']),
      ],
      states: { 'shop/mid': 'parked' },
    })
    expect(stallsOf(world, T).found.map((one) => one.tasks)).toEqual([['shop/mid', 'shop/last']])
  })

  it('is a wait on a task whose rule is settled where nothing is ever pushed', () => {
    const rules = new Map([
      ['shop/review', { done: 'settled' as const, push: 'never' as const }],
      ['shop/pushed', { done: 'settled' as const, push: 'branch-and-review' as const }],
    ])
    const world = (finished: Record<string, number> = {}) =>
      facts({
        queued: [queued('shop/after', ['shop/review']), queued('shop/fine', ['shop/pushed'])],
        states: { 'shop/review': 'review', 'shop/pushed': 'review' },
        rules,
        finished,
      })
    const look = stallsOf(world(), T)
    expect(keys(look)).toEqual(['waits_never_end:shop/review'])
    expect(look.found[0]?.says).toContain('(done: settled), but shop never pushes (push: never)')
    expect(look.found[0]?.says).toContain('Mark shop/review done once its work is in')
    // Marked done after all: nothing waits on it any more.
    expect(keys(stallsOf(world({ 'shop/review': T }), T))).toEqual([])
  })
})

describe('finished work on no remote', () => {
  const branch = (commits: number | null, finishedAgo: number) => ({
    unpushed: [
      {
        project: 'shop',
        branch: 'tade/refunds',
        commits,
        tasks: ['shop/refunds'],
        push: 'never' as const,
      },
    ],
    finished: { 'shop/refunds': T - finishedAgo },
  })

  it('is said a day after the work finished, with how many commits and why', () => {
    expect(keys(stallsOf(facts(branch(35, UNPUSHED_MS)), T))).toEqual([])
    const look = stallsOf(facts(branch(35, UNPUSHED_MS + 1)), T)
    expect(keys(look)).toEqual(['work_unpushed:shop:tade/refunds'])
    expect(look.found[0]?.says).toContain('tade/refunds in shop has 35 commits no remote has')
    expect(look.found[0]?.says).toContain('shop pushes: never')
  })

  it('is nothing where everything is pushed, and unread where git could not say', () => {
    expect(keys(stallsOf(facts(branch(0, 3 * UNPUSHED_MS)), T))).toEqual([])
    const unread = stallsOf(facts(branch(null, 3 * UNPUSHED_MS)), T)
    expect(unread.found).toEqual([])
    expect(unread.unread).toEqual(['work_unpushed:shop:tade/refunds'])
    expect(stallsOf(facts({}), T).unlooked).toEqual(['work_unpushed'])
  })
})

describe('said once per occurrence', () => {
  // shop/b waits through shop/a, which the queue holds: no hold names shop/b.
  const chain = [queued('shop/a', ['shop/held']), queued('shop/b', ['shop/a'])]
  const stuck = facts({ queued: chain, states: { 'shop/held': 'parked' } })
  const moving = facts({ queued: chain, states: { 'shop/held': 'working' } })

  /** The journal as it would be once each line to write had been written. */
  const written = (events: TadeEvent[], said: ReturnType<typeof stallsToTell>): TadeEvent[] => [
    ...events,
    ...said.gone.map((one) => {
      const input = stallLine(one, true)
      return line('stall_found', input.task ?? null, T, input.detail)
    }),
    ...said.tell.map((one) => {
      const input = stallLine(one)
      return line('stall_found', input.task ?? null, T, input.detail)
    }),
  ]

  it('tells a finding once, says it went when it goes, and tells it again when it comes back', () => {
    let journal: TadeEvent[] = []
    const first = stallsToTell(stallsOf(stuck, T), journal)
    expect(first.tell.map((one) => one.key)).toEqual(['waits_never_end:shop/held'])
    journal = written(journal, first)
    // Every look after, while it stands: nothing.
    for (let i = 0; i < 5; i++) {
      expect(stallsToTell(stallsOf(stuck, T + i * HOUR), journal)).toEqual({ tell: [], gone: [] })
    }
    // Picked up: written down as gone, and not told.
    const healed = stallsToTell(stallsOf(moving, T), journal)
    expect(healed.tell).toEqual([])
    expect(healed.gone.map((one) => one.key)).toEqual(['waits_never_end:shop/held'])
    journal = written(journal, healed)
    expect(stallsToTell(stallsOf(moving, T), journal)).toEqual({ tell: [], gone: [] })
    // Parked again: a new occurrence, told again.
    expect(stallsToTell(stallsOf(stuck, T), journal).tell).toHaveLength(1)
  })

  it('never says gone what nobody could look for', () => {
    const lost = facts({
      unpushed: [{ project: 'shop', branch: 'b', commits: 3, tasks: ['shop/x'], push: 'never' }],
      finished: { 'shop/x': T - 2 * UNPUSHED_MS },
    })
    const journal = written([], stallsToTell(stallsOf(lost, T), []))
    // Not asked of git this time, then asked and unanswered: it stands.
    expect(stallsToTell(stallsOf(facts({}), T), journal).gone).toEqual([])
    const unread = facts({
      unpushed: [{ project: 'shop', branch: 'b', commits: null, tasks: ['shop/x'], push: 'never' }],
      finished: { 'shop/x': T - 2 * UNPUSHED_MS },
    })
    expect(stallsToTell(stallsOf(unread, T), journal).gone).toEqual([])
  })

  it('leaves standing, as another machine reads the lines, what was said and not taken back', () => {
    const standing = new Map()
    const first = stallLine(stallsOf(stuck, T).found[0] as never)
    const said = line('stall_found', first.task ?? null, T, first.detail)
    stallStep(standing, said)
    stallStep(standing, line('turn_done', 'shop/a', T))
    expect([...standing.values()].map((one) => one?.seq)).toEqual([said.seq])
    const gone = stallLine(stallsOf(stuck, T).found[0] as never, true)
    stallStep(standing, line('stall_found', gone.task ?? null, T, gone.detail))
    expect([...standing.values()]).toEqual([null])
  })
})

describe('how long, said', () => {
  it('reads as a person says it', () => {
    expect(stallFor(30 * 60_000)).toBe('30 minutes')
    expect(stallFor(HOUR + 1)).toBe('an hour')
    expect(stallFor(16 * HOUR)).toBe('16 hours')
    expect(stallFor(5 * 24 * HOUR)).toBe('5 days')
  })
})
