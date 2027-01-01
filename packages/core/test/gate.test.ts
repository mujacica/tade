import { describe, expect, it } from 'vitest'
import { keptFromCleanup } from '../src/cleanup-kept.ts'
import { finishedFrom } from '../src/done.ts'
import type { EventType, TadeEvent } from '../src/events.ts'
import {
  afterGates,
  GATE_PENDING_MS,
  gateHolds,
  gateSays,
  gatesFrom,
  heldFinished,
  judgedSays,
  settledSays,
  withGates,
} from '../src/gate.ts'
import type { Workspace } from '../src/model.ts'
import { type Queued, type QueueFacts, queueStateOf } from '../src/queue.ts'
import { describeWork, summariseWork } from '../src/summary.ts'
import { noAgentWaits, waitStep, wakesDue } from '../src/waits.ts'

// A gate on finished work, held as part of the task it judges: while it checks
// and while its verdict is red, the task does not count as finished anywhere —
// the queue, a wait on it, status, a cleanup — and a person settles it.

const T0 = Date.parse('2026-12-25T09:00:00Z')
let seq = 0
function line(
  type: EventType,
  task: string,
  at: number,
  detail: Record<string, unknown> = {},
): TadeEvent {
  seq++
  return {
    seq,
    ts: new Date(at).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

const done = (task: string, at: number) => line('task_done', task, at, { by: 'agent' })
const checking = (task: string, at: number) =>
  line('gate_checking', task, at, {
    gate: 'done-gate',
    run: 'r1',
    why: 'it changed 2 UI files',
    until: at + 30 * 60_000,
  })
const red = (task: string, at: number) =>
  line('gate_judged', task, at, {
    gate: 'done-gate',
    run: 'r1',
    state: 'failed',
    summary: '1 done, 1 not done',
    points: ['not done: fits a phone — no phone row'],
    shots: '/home/projects/shop/done-gate/plans/r1/shots/phone.png',
  })

describe('a gate on a finished task', () => {
  it('holds it from counting as finished while it checks, and lets go at a look that never ended', () => {
    const lines = [done('shop/plans', T0), checking('shop/plans', T0 + 1_000)]
    const gates = gatesFrom(lines)
    const finished = finishedFrom(lines)
    expect([...heldFinished(finished, gates, T0 + 2_000).keys()]).toEqual([])
    expect(gateSays(gates.get('shop/plans')!)).toBe('checking · done-gate: it changed 2 UI files')
    // The window closed under the look: past its `until` it holds nothing.
    expect([...heldFinished(finished, gates, T0 + 31 * 60_000).keys()]).toEqual(['shop/plans'])
  })

  it('holds a red verdict until a person overrules it, and only red holds', () => {
    const base = [done('shop/plans', T0), checking('shop/plans', T0 + 1), red('shop/plans', T0 + 2)]
    const finished = finishedFrom(base)
    const later = T0 + 7 * 86_400_000
    // Red: held for as long as nobody settles it, whatever the clock says.
    expect(heldFinished(finished, gatesFrom(base), later).has('shop/plans')).toBe(false)
    const overruled = [
      ...base,
      line('gate_settled', 'shop/plans', T0 + 3, { how: 'overruled', said: 'on purpose' }),
    ]
    expect(heldFinished(finished, gatesFrom(overruled), later).has('shop/plans')).toBe(true)
    // Nothing found, or a look that could not see: no reason to hold anything.
    for (const state of ['skipped', 'cancelled']) {
      const looked = [
        ...base.slice(0, 2),
        line('gate_judged', 'shop/plans', T0 + 2, { state, summary: 'x' }),
      ]
      expect(heldFinished(finished, gatesFrom(looked), later).has('shop/plans')).toBe(true)
    }
  })

  it('reads a task sent back as work again until it finishes again', () => {
    const sent = [
      done('shop/plans', T0),
      red('shop/plans', T0 + 1),
      line('gate_settled', 'shop/plans', T0 + 2, { how: 'sent back', said: '' }),
      line('run_started', 'shop/plans', T0 + 3),
    ]
    const gates = gatesFrom(sent)
    expect(gateHolds(gates.get('shop/plans'), T0 + 10)).toBe(true)
    expect(heldFinished(finishedFrom(sent), gates, T0 + 10).has('shop/plans')).toBe(false)
    const again = [...sent, done('shop/plans', T0 + 4)]
    expect(heldFinished(finishedFrom(again), gatesFrom(again), T0 + 10).has('shop/plans')).toBe(
      true,
    )
  })

  it('holds a finished task in a gated project from its task_done until the gate first says something', () => {
    const gated = (project: string) => (project === 'shop' ? 'done-gate' : null)
    const lines = [done('shop/plans', T0), done('other/x', T0)]
    const gates = gatesFrom(lines, gated)
    const finished = finishedFrom(lines)
    expect([...heldFinished(finished, gates, T0 + 1_000).keys()]).toEqual(['other/x'])
    // A gate that never looks holds nothing for long.
    expect(heldFinished(finished, gates, T0 + GATE_PENDING_MS).has('shop/plans')).toBe(true)
    // Its word that it will not look lets go at once.
    const skipped = [
      ...lines,
      line('gate_judged', 'shop/plans', T0 + 5, { state: 'skipped', summary: 'not looked at' }),
    ]
    expect(heldFinished(finished, gatesFrom(skipped, gated), T0 + 10).has('shop/plans')).toBe(true)
  })

  it('says what holds a task on its row: checking reads as working, red as waiting on a person', () => {
    const task = (state: string) => ({ id: 'shop/plans', state, reason: 'agent idle' })
    const ws = {
      projects: [{ name: 'shop', tasks: [task('review'), { ...task('merged'), id: 'shop/m' }] }],
      warnings: [],
    } as unknown as Workspace
    const checked = gatesFrom([checking('shop/plans', T0), checking('shop/m', T0)])
    const one = withGates(ws, checked, T0 + 1).projects[0]?.tasks
    expect(one?.[0]).toMatchObject({ state: 'working', reason: /^checking · done-gate/ })
    // A merge, which nothing takes back, is left as it is.
    expect(one?.[1]).toMatchObject({ state: 'merged' })
    const judged = withGates(ws, gatesFrom([red('shop/plans', T0)]), T0 + 1).projects[0]?.tasks
    expect(judged?.[0]).toMatchObject({ state: 'blocked', reason: /^held · done-gate: .*1 done/ })
  })

  it('reads a red of the orchestrator’s as work to look at, and as the person’s once it is passed on', () => {
    const ws = {
      projects: [{ name: 'shop', tasks: [{ id: 'shop/plans', state: 'review', reason: '' }] }],
      warnings: [],
    } as unknown as Workspace
    const judged = red('shop/plans', T0)
    judged.detail.decides = 'orchestrator'
    const row = (lines: TadeEvent[]) =>
      withGates(ws, gatesFrom(lines), T0 + 9).projects[0]?.tasks[0]
    // Nothing that would put it in the person's Inbox, and still not finished.
    expect(row([judged])).toMatchObject({ state: 'review', reason: /Tade decides$/ })
    expect(gateHolds(gatesFrom([judged]).get('shop/plans'), T0 + 9)).toBe(true)
    const passed = line('gate_passed', 'shop/plans', T0 + 1, { why: 'taste' })
    expect(row([judged, passed])).toMatchObject({ state: 'blocked', reason: /send it back$/ })
  })

  it.each([
    ['orchestrator', 'overruled', 'The orchestrator overruled the done-gate’s verdict: why'],
    ['orchestrator', 'sent back', 'The orchestrator sent it back on the done-gate’s points: why'],
    ['person', 'overruled', 'The person overruled the done-gate’s verdict: why'],
    ['person', 'sent back', 'The person sent it back on the done-gate’s points: why'],
    // An older line, which only says who carried it out: never read as whose decision it was.
    [undefined, 'overruled', 'The done-gate’s verdict was overruled: why'],
    [undefined, 'sent back', 'It was sent back on the done-gate’s points: why'],
  ])('says a red decided by %s and %s as exactly that', (decided, how, says) => {
    const detail = { gate: 'done-gate', how, said: 'why', by: 'orchestrator' }
    const settled = line('gate_settled', 'shop/plans', T0 + 2, {
      ...detail,
      ...(decided ? { decided } : {}),
    })
    expect(settledSays(settled)).toBe(says)
    // And that is what its task's own account carries.
    const work = summariseWork([red('shop/plans', T0 + 1), settled], 'shop/plans', T0 + 3)
    expect(work.notable).toContain(says)
  })

  it('says what was looked at before a red was overruled, and nothing where no words were kept', () => {
    const settled = (detail: Record<string, unknown>) =>
      settledSays(line('gate_settled', 'shop/plans', T0, { gate: 'done-gate', ...detail }))
    const overruled = { how: 'overruled', decided: 'orchestrator' }
    expect(settled({ ...overruled, said: 'fine', looked: 'a-phone.png' })).toBe(
      'The orchestrator overruled the done-gate’s verdict: fine (looked at a-phone.png)',
    )
    expect(settled(overruled)).toBe('The orchestrator overruled the done-gate’s verdict')
  })

  it('says a red verdict in what its task has been doing until a person settles it', () => {
    const lines = [done('shop/plans', T0), red('shop/plans', T0 + 1)]
    expect(describeWork(summariseWork(lines, 'shop/plans', T0 + 2), T0 + 2)).toContain(
      '- not done: fits a phone — no phone row',
    )
    const settled = [
      ...lines,
      line('gate_settled', 'shop/plans', T0 + 3, { how: 'overruled', said: 'fine' }),
    ]
    expect(describeWork(summariseWork(settled, 'shop/plans', T0 + 4), T0 + 4)).not.toContain(
      'done-gate found',
    )
  })

  it('says its verdict in the thread as a line per point and the shots', () => {
    expect(judgedSays(red('shop/plans', T0))).toBe(
      [
        'The done-gate found 1 done, 1 not done.',
        '- not done: fits a phone — no phone row',
        'Shots: /home/projects/shop/done-gate/plans/r1/shots/phone.png',
      ].join('\n'),
    )
  })
})

describe('what waits on a task a gate holds', () => {
  const waiter: Queued = {
    task: 'shop/next',
    project: 'shop',
    parked: false,
    start: { after: [{ task: 'shop/plans', why: 'builds on it' }], touches: [] },
  } as unknown as Queued

  it('stays queued, and is not held as though its dependency went wrong', () => {
    const lines = [done('shop/plans', T0), red('shop/plans', T0 + 1)]
    const raw = finishedFrom(lines)
    const finished = heldFinished(raw, gatesFrom(lines), T0 + 2)
    const facts: QueueFacts = {
      tasks: new Map([['shop/plans', { state: 'review', reason: 'agent stopped' }]]),
      finished,
      gated: new Set(['shop/plans']),
      events: [line('run_exited', 'shop/plans', T0, { stopped: true }), ...lines],
      now: T0 + 2,
    }
    expect(queueStateOf(waiter, facts)).toEqual({ kind: 'waiting', on: ['shop/plans'] })
    // Overruled, it is finished, and what waits on it is ready.
    expect(queueStateOf(waiter, { ...facts, finished: raw, gated: new Set() })).toEqual({
      kind: 'ready',
    })
  })

  it('a tade_wait on it is not woken until the gate is settled', () => {
    const waits = noAgentWaits()
    waitStep(
      waits,
      line('agent_waiting', 'shop/next', T0, {
        id: 'w1',
        for: 'task',
        on: 'shop/plans',
        what: 'x',
      }),
    )
    waitStep(waits, done('shop/plans', T0 + 1))
    waitStep(waits, checking('shop/plans', T0 + 2))
    expect(wakesDue(waits, T0 + 3)).toEqual([])
    waitStep(waits, line('gate_judged', 'shop/plans', T0 + 4, { state: 'skipped' }))
    expect(wakesDue(waits, T0 + 5).map((one) => one.by)).toEqual(['task'])
  })
})

describe('a cleanup of finished agents', () => {
  const nothing = { inbox: [], gated: new Set<string>(), findings: [] }

  it('keeps a task while anything is still open for it, and says which', () => {
    expect(keptFromCleanup('shop/a', nothing)).toBeNull()
    expect(keptFromCleanup('shop/a', { ...nothing, gated: new Set(['shop/a']) })).toMatch(
      /done-gate verdict/,
    )
    expect(
      keptFromCleanup('shop/a', {
        ...nothing,
        inbox: [{ task: 'shop/a', says: 'shop/a: the done-gate found 1 not done\n- more' }],
      }),
    ).toBe('it has an Inbox item open: shop/a: the done-gate found 1 not done')
    const finding = {
      tasks: ['shop/a'],
      question: 'swallowed_error',
      stillThere: true,
      account: null,
      verdict: null,
    }
    expect(keptFromCleanup('shop/a', { ...nothing, findings: [finding] })).toMatch(
      /swallowed_error/,
    )
    // Accounted for, judged, or gone from the code: nothing waits on its agent.
    for (const settled of [
      { account: { did: 'fixed' } },
      { verdict: { was: 'confirmed' } },
      { stillThere: false },
    ]) {
      expect(
        keptFromCleanup('shop/a', { ...nothing, findings: [{ ...finding, ...settled }] }),
      ).toBeNull()
    }
    expect(
      keptFromCleanup('shop/a', { ...nothing, inbox: [{ task: 'shop/b', says: 'other' }] }),
    ).toBeNull()
  })
})

describe('a finish read where its gate let go of it', () => {
  const T = 'shop/plans'
  const settled = (how: string, at: number) =>
    line('gate_settled', T, at, { gate: 'done-gate', run: 'r1', how, said: 'x' })
  const green = (at: number) =>
    line('gate_judged', T, at, { gate: 'done-gate', run: 'r1', state: 'skipped', summary: 'ok' })
  const dones = (lines: TadeEvent[], now = T0 + 60_000, gated = false) => {
    const read = afterGates(lines, now, gated ? () => 'done-gate' : undefined)
    return {
      at: read.events
        .filter((one) => one.type === 'task_done')
        .map((one) => Date.parse(one.ts) - T0),
      held: [...read.held],
    }
  }

  it('leaves it out while it is checked or red, and says it once at the line that let go', () => {
    const lines = [done(T, T0), checking(T, T0 + 1_000)]
    expect(dones(lines)).toEqual({ at: [], held: [T] })
    expect(dones([...lines, green(T0 + 5_000)])).toEqual({ at: [5_000], held: [] })
    expect(dones([...lines, red(T, T0 + 5_000)])).toEqual({ at: [], held: [T] })
    expect(dones([...lines, red(T, T0 + 5_000), settled('overruled', T0 + 9_000)])).toEqual({
      at: [9_000],
      held: [],
    })
  })

  it('never says it of work sent back, until it finishes again', () => {
    const back = [
      done(T, T0),
      checking(T, T0 + 1_000),
      red(T, T0 + 5_000),
      settled('sent back', T0 + 6_000),
    ]
    expect(dones(back)).toEqual({ at: [], held: [] })
    expect(
      dones([...back, done(T, T0 + 20_000), checking(T, T0 + 21_000), green(T0 + 30_000)]),
    ).toEqual({ at: [30_000], held: [] })
  })

  it('says it where it was for work no gate looked at, and where a look never ended', () => {
    expect(dones([done(T, T0)])).toEqual({ at: [0], held: [] })
    expect(dones([done(T, T0), checking(T, T0 + 1_000)], T0 + 3_600_000)).toEqual({
      at: [0],
      held: [],
    })
    // In a gated project it waits for the first word, and no longer.
    expect(dones([done(T, T0)], T0 + 1_000, true)).toEqual({ at: [], held: [T] })
    expect(dones([done(T, T0)], T0 + GATE_PENDING_MS, true)).toEqual({ at: [0], held: [] })
  })

  it('stays where it was for work from before its project had a gate, whatever came after', () => {
    const late = T0 + GATE_PENDING_MS
    const ever = T0 + 86_400_000
    // Removed inside the minutes a gate has to speak, and after them.
    for (const at of [T0 + 60_000, late]) {
      expect(dones([done(T, T0), line('task_removed', T, at)], ever, true)).toEqual({
        at: [0],
        held: [],
      })
    }
    const reopened = [done(T, T0), line('run_started', T, late, { told: true })]
    expect(dones(reopened, ever, true)).toEqual({ at: [0], held: [] })
    expect(gatesFrom(reopened, () => 'done-gate').has(T)).toBe(false)
    expect(dones([...reopened, done(T, late + 1)], ever, true)).toEqual({
      at: [0, GATE_PENDING_MS + 1],
      held: [],
    })
    // Relaunched by a restart minutes after it finished, and told nothing.
    const relaunched = [done(T, T0), line('run_started', T, T0 + 60_000)]
    expect(dones(relaunched, T0 + 120_000, true)).toEqual({ at: [], held: [T] })
    expect(dones(relaunched, ever, true)).toEqual({ at: [0], held: [] })
    // Told to go on while a gate may still speak, it is work again; and a red stays red.
    const soon = [done(T, T0), line('run_started', T, T0 + 60_000, { told: true })]
    expect(dones(soon, ever, true)).toEqual({ at: [], held: [] })
    const red1 = [done(T, T0), red(T, T0 + 1_000), line('task_removed', T, late)]
    expect(dones(red1, ever, true)).toEqual({ at: [], held: [] })
  })

  it('keeps when its agent said it, for what was decided meanwhile', () => {
    const lines = [done(T, T0), checking(T, T0 + 1_000), green(T0 + 5_000)]
    const [one] = afterGates(lines, T0 + 9_000).events.filter((each) => each.type === 'task_done')
    expect(one?.detail.said_at).toBe(new Date(T0).toISOString())
  })

  it('is not held for ever by an agent Tade itself brought back', () => {
    const lines = [
      done(T, T0),
      checking(T, T0 + 1_000),
      line('run_started', T, T0 + 2_000, { back: true }),
    ]
    expect(gatesFrom(lines).get(T)?.kind).toBe('checking')
    expect(dones([...lines, green(T0 + 5_000)])).toEqual({ at: [5_000], held: [] })
  })
})

describe('the person’s word on a task a gate looks at', () => {
  const T = 'tade/background-jobs-open'
  const AT = Date.parse('2027-01-01T16:50:17.404Z')
  const mine = (at: number, detail: Record<string, unknown> = { by: 'you' }) =>
    line('task_done', T, at, detail)
  const finishedAt = (lines: TadeEvent[], now: number) =>
    heldFinished(
      finishedFrom(lines),
      gatesFrom(lines, () => 'done-gate'),
      now,
    ).has(T)

  it('finishes it at once, past a red and a look still going, and keeps the red written', () => {
    // 1 Jan 2027: two looks at one commit, both red, then "ok mark the task as done".
    const red2 = [
      done(T, AT),
      checking(T, AT + 210_000),
      checking(T, AT + 210_250),
      red(T, AT + 382_000),
      red(T, AT + 382_020),
    ]
    const now = AT + 450_000
    expect(finishedAt(red2, now)).toBe(false)
    for (const detail of [
      { by: 'you' },
      { by: 'device 08afcc13fc35506c' },
      { by: 'agent', person: 'ok mark the task as done' },
    ]) {
      const lines = [...red2, mine(now - 1, detail)]
      expect(finishedAt(lines, now), JSON.stringify(detail)).toBe(true)
      // What a look still going says afterwards is written and holds nothing.
      expect(finishedAt([...lines, checking(T, now), red(T, now + 1)], now + 2)).toBe(true)
    }
    // Nobody else's word does: an agent alone never clears its own gate.
    for (const by of ['agent', 'orchestrator', 'rule'])
      expect(finishedAt([...red2, mine(now - 1, { by })], now), by).toBe(false)
  })

  it('stays when its agent is only opened to be told something, and ends when it is sent back', () => {
    const lines = [done(T, AT), red(T, AT + 1), mine(AT + 2)]
    const now = AT + 10
    expect(finishedAt([...lines, line('run_started', T, AT + 3)], now)).toBe(true)
    expect(finishedAt([...lines, line('run_started', T, AT + 3, { back: true })], now)).toBe(true)
    const sent = line('gate_settled', T, AT + 3, { how: 'sent back', said: 'the button' })
    expect(finishedAt([...lines, sent], now)).toBe(false)
  })
})
