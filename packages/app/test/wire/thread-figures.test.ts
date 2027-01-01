import { ConfigSchema } from '@tade/core'
import type { LaneRecord } from '@tade/workbench/registry'
import { describe, expect, it } from 'vitest'
import { THREAD_WAITS, threadDoingOf, threadFigures } from '../../src/wire/thread-figures.ts'

// What the Threads place's chips and rows say beside the fold: each topic's and
// channel's model, a draft's, and how each running topic agent stands — read off
// the registry's lanes and whether each is in a turn, never guessed.

const model = (label: string) => ({
  asked: null,
  model: null,
  label,
  account: null,
  thinking: null,
  from: 'default' as const,
  pending: false,
})

const lane = (id: string, alive = true) =>
  ({
    id,
    alive,
    spec: { cwd: '/Users/me' },
    harness: 'durable',
    startedAt: 1,
    openedAt: 1,
  }) as unknown as LaneRecord

describe('thread figures', () => {
  it('says each topic’s model and its channel’s, never a task thread’s, and the draft’s', () => {
    const got = threadFigures(
      { lanes: () => [], turnOf: () => 'unknown' },
      ConfigSchema.parse({}),
      { modelOf: (one) => model(`for ${one.key}`), channelModel: (c) => model(`in ${c}`) },
      {
        threads: [
          { key: 'topic:k7f2', home: 'channel:general' },
          { key: 'task:tade/fix', home: 'channel:general' },
        ] as never,
      },
      ['channel:general'],
      'small\0channel:general',
    )
    expect(got.models.get('topic:k7f2')?.label).toBe('for topic:k7f2')
    expect(got.models.has('task:tade/fix')).toBe(false)
    expect(got.models.get('channel:general')?.label).toBe('in channel:general')
    // A draft's chosen size is what it says it runs on.
    expect(got.models.get('draft')?.from).toBe('thread')
  })

  it('says a running topic agent is working in a turn and idle between, and nothing of a dead lane', () => {
    const got = threadFigures(
      {
        lanes: () => [
          lane('here/k7f2/agent'),
          lane('here/d15c/agent'),
          lane('here/o1d0/agent', false),
        ],
        turnOf: (run) => (run === 'here/k7f2/agent' ? 'running' : 'idle'),
      },
      ConfigSchema.parse({}),
      { modelOf: () => null, channelModel: (c) => model(c) },
      { threads: [] },
      [],
      null,
    )
    expect(Object.fromEntries(got.agents)).toEqual({
      'topic:k7f2': 'working',
      'topic:d15c': 'idle',
    })
    expect(got.models.has('draft')).toBe(false)
  })
})

describe('a thread agent between turns, in the window', () => {
  // 30 Dec: `thinking…` hours after the answer. Alive is not working, and neither is a turn
  // nobody here has heard of since the window opened.
  const figures = (turn: 'running' | 'idle' | 'unknown', alive = true) =>
    threadFigures(
      { lanes: () => [lane('here/k7f2/agent', alive)], turnOf: () => turn },
      ConfigSchema.parse({}),
      { modelOf: () => null, channelModel: (c) => model(c) },
      { threads: [{ key: 'topic:k7f2', home: 'channel:general', waiting: 0 }] as never },
      [],
      null,
    )

  it('works only in a turn: not once it ended, nor after a reload, nor stopped or gone mid-turn', () => {
    expect(figures('running').agents.get('topic:k7f2')).toBe('working')
    expect(figures('running').doing.get('topic:k7f2')).toBe('Thinking')
    for (const turn of ['idle', 'unknown'] as const) {
      expect(figures(turn).agents.get('topic:k7f2')).toBe('idle')
      expect(figures(turn).doing.get('topic:k7f2')).toBe('Idle')
    }
    expect(figures('running', false).agents.size).toBe(0)
    expect(figures('running', false).doing.size).toBe(0)
  })
})

describe('a thread agent’s state word (design §4.4)', () => {
  const calls = (
    did: { at: number; tool: string; about: string; ok: boolean | null }[],
    end = 0,
  ) => [{ task: 'here/k7f2', did, ends: end > 0 ? [{ at: end }] : [] }]
  const lanes = (turn: 'running' | 'idle') => ({
    lanes: () => [lane('here/k7f2/agent'), lane('here/gone/agent', false)],
    turnOf: () => turn,
  })

  it('says the call it has open in the agent rows’ words, else thinking, idle between turns', () => {
    const open = calls([{ at: 5, tool: 'bash', about: 'pnpm test', ok: null }], 2)
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 0, open)).toBe('Running the tests')
    // A call that ended, or one from a turn before, is not what it does now.
    const done = calls([{ at: 5, tool: 'bash', about: 'pnpm test', ok: true }])
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 0, done)).toBe('Thinking')
    const before = calls([{ at: 1, tool: 'bash', about: 'pnpm test', ok: null }], 2)
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 0, before)).toBe('Thinking')
    expect(threadDoingOf(lanes('idle'), 'topic:k7f2', 0, open)).toBe('Idle')
  })

  it('says what the call it is writing is about to do, until one is open', () => {
    const did = (ok: boolean | null) => [
      {
        ...calls([{ at: 5, tool: 'bash', about: 'pnpm test', ok }])[0],
        task: 'here/k7f2',
        did: [{ at: 5, tool: 'bash', about: 'pnpm test', ok }],
        ends: [],
        next: { tool: 'edit' },
      },
    ]
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 0, did(true))).toBe('About to edit a file')
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 0, did(null))).toBe('Running the tests')
  })

  it('says it waits for you where its thread asks, and nothing where no agent runs', () => {
    expect(threadDoingOf(lanes('running'), 'topic:k7f2', 1, [])).toBe(THREAD_WAITS)
    expect(threadDoingOf(lanes('running'), 'topic:gone', 0, [])).toBeNull()
    expect(threadDoingOf(lanes('running'), 'task:tade/fix', 0, [])).toBeNull()
  })

  it('is said of an agent a thread called only while it is in a turn', () => {
    const doing = (turn: 'running' | 'idle') =>
      threadFigures(
        {
          lanes: () => [lane('tade/ci/agent')],
          turnOf: () => turn,
          workers: {
            doingByTask: () => [
              {
                task: 'tade/ci',
                did: [{ at: 5, tool: 'bash', about: 'pnpm test', ok: null }],
                ends: [],
              },
            ],
          },
        },
        ConfigSchema.parse({}),
        { modelOf: () => null, channelModel: (c) => model(c) },
        { threads: [{ key: 'topic:k7f2', home: 'channel:general', agents: ['tade/ci'] }] as never },
        [],
        null,
        [{ task: 'tade/ci', state: turn === 'running' ? 'working' : 'review' }] as never,
      ).doing.get('tade/ci')
    expect(doing('running')).toBe('Running the tests')
    expect(doing('idle')).toBeUndefined()
  })

  it('is said beside each running topic agent in the figures', () => {
    const got = threadFigures(
      {
        ...lanes('running'),
        workers: { doingByTask: () => calls([{ at: 5, tool: 'read', about: 'app.ts', ok: null }]) },
      },
      ConfigSchema.parse({}),
      { modelOf: () => null, channelModel: (c) => model(c) },
      { threads: [{ key: 'topic:k7f2', home: 'channel:general', waiting: 0 }] as never },
      [],
      null,
    )
    expect(Object.fromEntries(got.doing)).toEqual({ 'topic:k7f2': 'Reading app.ts' })
  })
})
