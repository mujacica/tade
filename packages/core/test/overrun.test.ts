import { describe, expect, it } from 'vitest'
import type { Config } from '../src/config.ts'
import type { TadeEvent } from '../src/events.ts'
import {
  failingCall,
  followUpDepth,
  followUpDepthFor,
  type OverrunLimits,
  overrunLimitsFor,
  overrunOf,
  overrunSays,
  overrunsFrom,
  toPause,
  workedAt,
} from '../src/overrun.ts'
import { askedIn, waitingItems } from '../src/waiting.ts'

// Work that goes on too long: what counts as work, what is reported and paused, and that an
// answer is one for good — every fact read back out of journal lines, as after a restart.

const T = Date.UTC(2026, 11, 28, 8, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const TASK = 'app/refunds'
const LIMITS: OverrunLimits = { reportMs: 2 * HOUR, pauseMs: 4 * HOUR }

let seq = 0
const line = (
  minutes: number,
  type: string,
  detail: Record<string, unknown> = {},
  task: string | null = TASK,
): TadeEvent => ({
  seq: ++seq,
  ts: new Date(T + minutes * MIN).toISOString(),
  type: type as TadeEvent['type'],
  urgency: 'routine',
  task,
  lane: null,
  run: null,
  detail,
})
const begin = (at: number) => line(at, 'turn_started')
const end = (at: number, detail: Record<string, unknown> = { status: 'ok' }) =>
  line(at, 'turn_done', detail)
const item = (at: number, stage: 'report' | 'pause', more: Record<string, unknown> = {}) =>
  line(at, 'question_asked', {
    id: `overrun:${stage}`,
    question: `${stage}ed`,
    to: 'person',
    by: 'tade',
    stage,
    signs: [],
    agent: 'working',
    time: true,
    ...more,
  })
const answer = (at: number, stage: 'report' | 'pause', picked: number | null, words = '') =>
  line(at, 'question_answered', { id: `overrun:${stage}`, picked, answer: words, by: 'you' })

function task(events: TadeEvent[]) {
  const one = overrunsFrom(events).tasks.get(TASK)
  if (!one) throw new Error('no such task')
  return one
}
const worked = (events: TadeEvent[], at: number) => workedAt(task(events), T + at * MIN) / MIN
const over = (events: TadeEvent[], at: number, limits = LIMITS) =>
  overrunOf(task(events), limits, T + at * MIN)

describe('time worked on a task', () => {
  it('is its turns, added up across restarts and another run', () => {
    const lines = [begin(0), end(30), line(31, 'run_exited'), line(90, 'run_started'), begin(100)]
    expect(worked(lines, 110)).toBe(40)
  })

  it('stops while its agent waits for an answer or an approval', () => {
    const asked = [
      begin(0),
      line(10, 'question_asked', { id: 'q1', by: 'agent', to: 'person' }),
      line(300, 'question_answered', { id: 'q1', answer: 'yes' }),
    ]
    expect(worked(asked, 320)).toBe(30)
    const held = [
      begin(0),
      line(10, 'permission_request', { requestId: 'p1' }),
      line(60, 'permission_granted', { requestId: 'p1' }),
    ]
    expect(worked(held, 65)).toBe(15)
  })

  it('goes on while somebody else’s question about it is open', () => {
    const lines = [begin(0), line(10, 'question_asked', { id: 'q1', by: 'orchestrator' })]
    expect(worked(lines, 60)).toBe(60)
  })

  it('does not count a sleep, a closed Tade, or one that went without closing', () => {
    const slept = { from: T + 10 * MIN, to: T + 400 * MIN }
    expect(worked([begin(0), line(401, 'machine_slept', slept)], 410)).toBe(20)
    // Its turn ended before the sleep was noticed: the time asleep is taken back out.
    expect(worked([begin(0), end(401), line(402, 'machine_slept', slept)], 410)).toBe(11)
    expect(worked([begin(0), line(20, 'tade_closing', {}, null)], 500)).toBe(20)
    const crashed = [begin(0), line(15, 'output'), line(500, 'tade_opened', {}, null), begin(501)]
    expect(worked(crashed, 511)).toBe(25)
  })
})

describe('the two limits', () => {
  it('say nothing below the first, report at it, and pause at the second', () => {
    expect(over([begin(0)], 119)).toBeNull()
    expect(over([begin(0)], 120)).toMatchObject({ stage: 'report', time: true, signs: [] })
    const at = over([begin(0)], 240)
    expect(at).toMatchObject({ stage: 'pause', agent: 'working' })
    if (at) expect(toPause(task([begin(0)]), at, T + 240 * MIN)).toBe(true)
  })

  it('pause no agent that is between turns', () => {
    expect(over([begin(0), end(250)], 251)?.stage).toBe('report')
  })

  it('are each project’s own, then its group’s, then the machine’s, and 0 is never', () => {
    const config = {
      agents: { report_after_hours: 2, pause_after_hours: 4, follow_up_depth: 3 },
      groups: { work: { pause_after_hours: 6 } },
      projects: { app: { group: 'work', report_after_hours: 0, follow_up_depth: 0 }, web: {} },
    } as unknown as Config
    expect(overrunLimitsFor(config, 'app')).toEqual({ reportMs: null, pauseMs: 6 * HOUR })
    expect(overrunLimitsFor(config, 'web')).toEqual({ reportMs: 2 * HOUR, pauseMs: 4 * HOUR })
    expect(followUpDepthFor(config, 'app')).toBeNull()
    expect(followUpDepthFor(config, 'web')).toBe(3)
    expect(over([begin(0)], 9_000, { reportMs: null, pauseMs: null })).toBeNull()
  })

  it('stay paused once paused, whatever the limit is changed to', () => {
    const lines = [begin(0), line(240, 'agent_paused'), item(240, 'pause'), end(241)]
    expect(over(lines, 300, { reportMs: null, pauseMs: null })).toMatchObject({
      stage: 'pause',
      agent: 'still',
    })
  })
})

describe('an answer', () => {
  const paused = [begin(0), line(240, 'agent_paused'), item(240, 'pause'), end(241)]

  it('to keep going starts the count again, and its agent is owed a word', () => {
    const lines = [...paused, answer(600, 'pause', 0, 'Keep going, up to 4h more')]
    expect(task(lines)).toMatchObject({ resume: { words: '' }, item: null, pausedAt: null })
    // Told, and at work: nothing is owed, and it has its whole time again.
    const on = [...lines, begin(601)]
    expect(task(on).resume).toBeNull()
    expect(over(on, 601 + 119)).toBeNull()
    expect(over(on, 601 + 120)).toMatchObject({ stage: 'report', workedMs: 361 * MIN })
  })

  it('on a report tells its agent nothing: it never stopped', () => {
    const lines = [begin(0), item(120, 'report'), answer(130, 'report', 0)]
    expect(task(lines).resume).toBeNull()
    expect(over(lines, 249)).toBeNull()
  })

  it('in their own words is said to its agent, unless they say to stop', () => {
    expect(task([...paused, answer(600, 'pause', null, 'skip the docs')]).resume).toEqual({
      words: 'skip the docs',
    })
    const stop = task([...paused, answer(600, 'pause', null, 'Stop it.')])
    expect(stop).toMatchObject({ stop: true, resume: null })
  })

  it('to stop is owed until its agent has ended, and not after', () => {
    const lines = [...paused, answer(600, 'pause', 1, 'Stop it')]
    expect(task(lines).stop).toBe(true)
    expect(task([...lines, line(601, 'run_exited', { stopped: true })]).stop).toBe(false)
    expect(task([...lines, line(601, 'run_started', { back: true })]).stop).toBe(true)
    expect(task([...lines, line(601, 'run_started')]).stop).toBe(false)
  })

  it('typed to the paused agent itself lets it go on', () => {
    const typed = line(300, 'person_answered', { words: 'carry on', how: 'lane' })
    expect(over([...paused, typed, begin(301)], 310)).toBeNull()
    const sent = line(300, 'web_did', { tool: 'steer', why: 'done' })
    expect(over([...paused, sent, begin(301)], 310)).toBeNull()
  })
})

describe('what looks wrong', () => {
  const signs = (events: TadeEvent[], at: number) =>
    over(events, at)?.signs.map((one) => one.sign) ?? []
  const failed = (at: number, why = '500 internal error') => [
    begin(at),
    end(at + 1, { status: 'error', why }),
  ]

  it('is three failed turns in a row, said with why, and not two or a mended run', () => {
    const three = [...failed(0), ...failed(2), ...failed(4)]
    expect(signs(three.slice(0, 4), 6)).toEqual([])
    expect(signs(three, 6)).toEqual(['failed-turns'])
    expect(over(three, 6)?.signs[0]?.says).toContain('500 internal error')
    expect(signs([...three, begin(7), end(8)], 9)).toEqual([])
  })

  it('is not a turn its plan’s limit ended: that is a wait', () => {
    const limited = [0, 2, 4].flatMap((at) => failed(at, '429 rate limit reached'))
    expect(signs(limited, 6)).toEqual([])
    expect(signs(limited, 6 * 60)).toEqual(['wait-limit'])
  })

  it('is CI red three times in a row on its work', () => {
    const red = (at: number, state = 'failed') => line(at, 'ci_settled', { state })
    expect(signs([red(0), red(1), red(2)], 3)).toEqual(['red-ci'])
    expect(signs([red(0), red(1), red(2, 'passed'), red(3)], 4)).toEqual([])
  })

  it('is the same call failing again and again, with no success between', () => {
    const call = (at: number, ok: boolean, about = 'pnpm test') => ({ at, tool: 'bash', about, ok })
    const five = [1, 2, 3, 4, 5].map((at) => call(at, false))
    expect(failingCall(five, 0)).toEqual({ tool: 'bash', about: 'pnpm test', times: 5 })
    expect(failingCall(five, 2)).toBeNull()
    expect(failingCall([...five.slice(0, 4), call(5, true), call(6, false)], 0)).toBeNull()
  })

  it('is a wait that goes on far too long, counted across its deadlines, and no work', () => {
    const wait = (at: number) => line(at, 'agent_waiting', { id: `w${at}`, for: 'ci' })
    const lines = [begin(0), wait(1), end(2), line(200, 'agent_woken', { by: 'deadline' })]
    const again = [...lines, begin(200), wait(201), end(202)]
    expect(signs(again, 300)).toEqual([])
    expect(signs(again, 361)).toEqual(['wait-ci'])
    expect(over(again, 361)?.time).toBe(false)
    // Its own choice of time ends by itself.
    expect(signs([line(0, 'agent_waiting', { id: 'w', for: 'time' })], 2_000)).toEqual([])
  })

  it('is over once the person has answered it', () => {
    const three = [...failed(0), ...failed(2), ...failed(4)]
    expect(
      signs([...three, item(5, 'report', { time: false }), answer(6, 'report', 0)], 7),
    ).toEqual([])
  })
})

describe('its Inbox item', () => {
  it('is one, saying how it stands now, in place of its agent’s own stop', () => {
    const lines = [item(120, 'report'), item(150, 'report', { question: 'later', updated: true })]
    const asked = askedIn(lines)
    expect(asked.map((one) => one.question)).toEqual(['later'])
    const items = waitingItems({
      now: T,
      asked,
      documents: [],
      tasks: [{ task: TASK, mark: 'needs-you', reason: 'paused at its time limit' }],
    } as unknown as Parameters<typeof waitingItems>[0])
    expect(items.map((one) => [one.key, one.says])).toEqual([['asked:overrun:report', 'later']])
  })

  it('is not answered by words typed to the agent', () => {
    const typed = line(130, 'person_answered', { words: 'use the other API', how: 'lane' })
    expect(askedIn([item(120, 'report'), typed])[0]?.answered).toBeNull()
  })

  it('says which task, how long, what it is doing and what looks wrong', () => {
    const at = over([begin(0)], 125)
    if (!at) throw new Error('nothing over')
    const says = overrunSays(TASK, at, LIMITS, 'Running the tests')
    expect(says).toContain(`${TASK} is running long: it has worked 2h 5m.`)
    expect(says).toContain('Now: Running the tests.')
    expect(says).toContain('Nothing recorded looks wrong')
    expect(says).toContain('paused at 4h')
  })
})

describe('how deep a follow-up is', () => {
  it('counts back through the agents whose finds started it', () => {
    const made = (task: string, by: string) => line(0, 'task_created', { by }, task)
    const lines = [
      made('app/a', 'orchestrator'),
      made('app/b', 'agent:app/a'),
      made('app/c', 'agent:app/b'),
    ]
    expect(['app/a', 'app/b', 'app/c'].map((one) => followUpDepth(lines, one))).toEqual([0, 1, 2])
  })
})
