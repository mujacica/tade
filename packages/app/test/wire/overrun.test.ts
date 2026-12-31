import type { EventInput, TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import { OverrunWire } from '../../src/wire/overrun.ts'

// Work that runs long, from the window's side: one Inbox item written again, its agent paused at
// the second limit, and the person's answer carried out once — by this window or the next one.

const T = Date.UTC(2026, 11, 28, 8, 0, 0)
const MIN = 60_000
const TASK = 'app/refunds'

/** One journal, and as many windows on it as a test opens, one after another. */
function machine() {
  const journal: TadeEvent[] = []
  const did: string[] = []
  const told: string[] = []
  const at = { now: T }
  const world = {
    running: true,
    turn: 'running',
    stopped: new Set<string>(),
    refuse: '',
    tasks: [] as { task: string; reason: string }[],
    calls: [] as unknown[],
  }
  let open: OverrunWire | null = null
  const write = (input: EventInput) => {
    const event = {
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: {},
      ...input,
      seq: journal.length + 1,
      ts: new Date(at.now).toISOString(),
    } as TadeEvent
    journal.push(event)
    open?.heard(event)
  }
  const wire = {
    live: { worktreeOf: () => '/w/refunds', tasks: world.tasks },
    state: { transcript: [] },
    now: () => at.now,
    note: (err: unknown) => {
      throw err
    },
    opts: {
      home: '/nowhere',
      config: {
        agents: { report_after_hours: 2, pause_after_hours: 4 },
        projects: { app: {} },
        groups: {},
        surfaces: {},
        orchestrator: {},
        orchestrators: {},
      },
      client: {
        events: async () => [...journal],
        log: { append: async (input: EventInput) => write(input) },
        runs: () => (world.running ? [{ task: TASK }] : []),
        stopped: () => world.stopped,
        turnOf: () => world.turn,
        workers: { doingByTask: () => world.calls },
        pauseAgent: async () => {
          if (world.refuse) throw new Error(world.refuse)
          did.push('pause')
        },
        reopenAgent: async () => {
          did.push('reopen')
          world.running = true
        },
        steerAgent: async (_task: string, words: string) => void did.push(`told: ${words}`),
      },
    },
  } as unknown as Wiring
  const window = () => {
    open = new OverrunWire(wire, {
      orchestrator: () => ({
        started: true,
        tell: async (text: string) => void told.push(text),
        note: (text: string) => void told.push(text),
      }),
      stop: async () => {
        did.push('stop')
        world.running = false
        write({ type: 'run_exited', task: TASK, detail: { stopped: true } })
      },
    })
    return open
  }
  /** Beats at `minutes`, until nothing more comes of one. */
  const beat = async (minutes: number) => {
    at.now = T + minutes * MIN
    for (let n = 0; n < 5; n++) {
      open?.beat(at.now)
      await open?.settled()
    }
  }
  const lines = (type: string) => journal.filter((one) => one.type === type)
  const answer = (picked: number | null, words: string) =>
    write({
      type: 'question_answered',
      task: TASK,
      detail: { id: lines('question_asked').at(-1)?.detail.id, picked, answer: words, by: 'you' },
    })
  return { write, window, beat, lines, answer, did, told, world, at }
}

const begun = () => {
  const m = machine()
  m.write({ type: 'turn_started', task: TASK })
  m.window()
  return m
}
const paused = async () => {
  const m = begun()
  await m.beat(240)
  m.write({ type: 'turn_done', task: TASK, detail: { status: 'ok' } })
  await m.beat(241)
  return m
}

describe('work that runs long', () => {
  it('is one Inbox item, said again as it goes on, and told to the orchestrator once', async () => {
    const m = begun()
    await m.beat(119)
    expect(m.lines('question_asked')).toEqual([])
    await m.beat(121)
    await m.beat(125)
    expect(m.lines('question_asked')).toHaveLength(1)
    await m.beat(155)
    const [first, again] = m.lines('question_asked')
    expect(first?.detail.question).toContain('it has worked 2h 1m')
    expect(first?.detail.options).toEqual(['Keep going, up to 4h more', 'Stop it'])
    expect(again?.detail).toMatchObject({ id: first?.detail.id, updated: true })
    expect(again?.detail.question).toContain('it has worked 2h 35m')
    expect(m.told).toHaveLength(1)
    expect(m.did).toEqual([])
  })

  it('is paused at its limit once, with the report replaced by one item', async () => {
    const m = begun()
    await m.beat(121)
    await m.beat(240)
    await m.beat(241)
    expect(m.did).toEqual(['pause'])
    expect(m.lines('agent_paused')).toHaveLength(1)
    expect(m.lines('question_withdrawn')).toHaveLength(1)
    const last = m.lines('question_asked').at(-1)
    expect(last?.detail).toMatchObject({ stage: 'pause' })
    expect(last?.detail.question).toContain('is being paused')
  })

  it('says what its agent was doing before, once it is paused', async () => {
    const m = begun()
    const call = { at: 1, tool: 'bash', about: 'pnpm test refunds', ok: null }
    m.world.calls.push({ task: TASK, did: [call], ends: [] })
    await m.beat(121)
    await m.beat(240)
    m.world.turn = 'idle'
    m.world.tasks.push({ task: TASK, reason: 'paused at its time limit' })
    m.write({ type: 'turn_done', task: TASK, detail: { status: 'ok' } })
    await m.beat(275)
    const last = String(m.lines('question_asked').at(-1)?.detail.question)
    expect(last).toContain('is paused:')
    expect(last).toContain('Last seen: Running the tests')
    expect(last).not.toContain('paused at its time limit')
  })

  it('says it is still working where it could not be paused', async () => {
    const m = begun()
    m.world.refuse = 'its harness cannot'
    await m.beat(240)
    expect(m.lines('agent_paused')).toEqual([])
    expect(m.lines('question_asked').at(-1)?.detail.question).toContain(
      'could not be paused (its harness cannot), so it is still working',
    )
  })

  it('keeps going where it was, told once, on their yes', async () => {
    const m = await paused()
    m.answer(0, 'Keep going, up to 4h more')
    await m.beat(600)
    m.write({ type: 'turn_started', task: TASK })
    await m.beat(610)
    expect(m.did).toHaveLength(2)
    expect(m.did[1]).toContain('Carry on from where you are')
    expect(m.lines('question_asked').filter((one) => one.detail.updated !== true)).toHaveLength(1)
  })

  it('is stopped on their word, and asked about no more', async () => {
    const m = await paused()
    m.answer(1, 'Stop it')
    await m.beat(600)
    m.world.stopped.add(TASK)
    await m.beat(2_000)
    expect(m.did).toEqual(['pause', 'stop'])
  })
})

describe('after a restart', () => {
  it('an answer nobody carried out yet is, once, opening its agent again', async () => {
    const m = await paused()
    m.answer(0, 'Keep going, up to 4h more')
    m.world.running = false
    m.window()
    await m.beat(600)
    expect(m.did.slice(1)).toEqual(['reopen', expect.stringContaining('says to keep going')])
    m.write({
      type: 'message_sent',
      task: TASK,
      detail: { how: 'steer', said: String(m.did.at(-1)).slice('told: '.length) },
    })
    m.window()
    await m.beat(601)
    expect(m.did).toHaveLength(3)
  })

  it('an answered item stays answered, and a paused agent stays paused', async () => {
    const answered = begun()
    await answered.beat(121)
    answered.answer(0, 'Keep going, up to 4h more')
    answered.window()
    await answered.beat(230)
    expect(answered.lines('question_asked')).toHaveLength(1)

    const m = await paused()
    const before = m.lines('question_asked').length
    m.window()
    await m.beat(700)
    expect(m.did).toEqual(['pause'])
    expect(m.lines('question_asked')).toHaveLength(before)
  })
})

describe('a machine that slept', () => {
  it('is not read as work', async () => {
    const m = begun()
    await m.beat(1)
    const window = m.window()
    await m.beat(1)
    window.awake(m.at.now)
    m.at.now = T + 600 * MIN
    window.awake(m.at.now)
    await m.beat(600)
    expect(m.lines('machine_slept')).toHaveLength(1)
    expect(m.lines('question_asked')).toEqual([])
  })
})
