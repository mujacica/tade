import { ConfigSchema } from '@tade/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { ORCHESTRATOR_RUN, Orchestrator } from '../src/orchestrator.ts'

// The person's words reach it first, and are never lost to a summary.
//
// On 26 December ten messages of Amir's queued behind long turns and watch
// notifications, and a compaction folded three of them into a summary nobody
// acted on. So: their words go into the turn in flight, the way `tade_steer`
// reaches an agent; what Tade tells it meanwhile waits behind them and goes as
// one message; and their words are said again, verbatim, after every
// compaction until a reply has come after them. Against a scripted harness.

function harness(): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.hasConversation = async () => true
  return adapter
}

const yours = { how: 'owner', device: 'phone', theirs: true } as const

describe('the person’s words, first', () => {
  const started: Orchestrator[] = []
  afterEach(async () => {
    for (const one of started.splice(0)) await one.stop()
  })

  const start = async (adapter: FakeAdapter) => {
    const runDir = tmp('tade-first-run-')
    const one = await Orchestrator.start({
      home: tmp('tade-first-'),
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
    })
    started.push(one)
    return one
  }

  const said = (adapter: FakeAdapter) => adapter.prompted.map((one) => one.message)
  const idle = (adapter: FakeAdapter) => adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
  const reply = (adapter: FakeAdapter, text = 'On it.') =>
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text })

  it('says the call it has gone on from its words to write, by its tool', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const events: unknown[] = []
    one.onEvent((event) => events.push(event))
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message_delta', text: 'On it.' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'writing', tool: 'tade_plan' })
    expect(events).toEqual([
      { type: 'delta', text: 'On it.' },
      { type: 'writing', tool: 'tade_plan' },
    ])
  })

  it('steers their words from a device of theirs into the turn in flight, not after it', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.tell('A watch found a red check on main.')
    expect(one.busy).toBe(true)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'tool_call', tool: 'tade_status', callId: 'c1' })
    await one.askFrom('stop everything and look at the mobile app', yours)
    // Reached the harness now, as a steer its turn reads at the next step.
    expect(adapter.prompted).toHaveLength(2)
    expect(adapter.prompted[1]?.whenBusy).toBe('steer')
    expect(adapter.prompted[1]?.message).toContain('stop everything and look at the mobile app')
  })

  it('sends what is typed here into the turn in flight as a steer too', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.tell('A watch found a red check on main.')
    await one.ask('why is this so slow?')
    expect(adapter.prompted).toHaveLength(2)
    expect(adapter.prompted[1]?.whenBusy).toBeUndefined()
    expect(adapter.prompted[1]?.message).toContain('why is this so slow?')
  })

  it('holds Tade’s own messages behind their words, and sends them after as one', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.ask('open a terminal for me')
    // Three watch notifications while their words have had no reply.
    await one.tell('Jev flagged a swallowed error in app/refunds.')
    await one.tell('app/refunds left 2 things it did not fix.')
    await one.tell('A done-gate looked at app/web.')
    expect(said(adapter)).toHaveLength(1)
    // Answered, and the turn still going: a harness would take them one a turn after it.
    reply(adapter, 'Opened a terminal.')
    await new Promise((resolve) => setImmediate(resolve))
    expect(said(adapter)).toHaveLength(1)
    // The turn is over: the three go now, as one message.
    idle(adapter)
    await vi.waitFor(() => expect(said(adapter)).toHaveLength(2))
    const batch = said(adapter)[1] ?? ''
    expect(batch).toContain('held these 3 messages back')
    expect(batch).toContain('Jev flagged a swallowed error in app/refunds.')
    expect(batch).toContain('app/refunds left 2 things it did not fix.')
    expect(batch).toContain('A done-gate looked at app/web.')
    expect(adapter.prompted[1]?.whenBusy).toBe('queue')
  })

  it('says a turn is on their words, and never one on what Tade told it', async () => {
    const adapter = harness()
    const one = await start(adapter)
    // A schedule came due, or an agent finished: what it makes now nobody asked for.
    await one.tell('It is time for "Nightly", a schedule you made.')
    expect([one.busy, one.forPerson]).toEqual([true, false])
    // Their words steered into that same turn: from here on it is theirs.
    await one.askFrom('and start one on the fan noise', yours)
    expect(one.forPerson).toBe(true)
    idle(adapter)
    await vi.waitFor(() => expect(one.busy).toBe(false))
    expect(one.forPerson).toBe(false)
    await one.tell('A watch found a red check on main.')
    expect(one.forPerson).toBe(false)
  })

  it('sends their words ahead of a notification that came first and is still waiting', async () => {
    const adapter = harness()
    const one = await start(adapter)
    let finish = () => {}
    adapter.compact = () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
    const compacting = one.compact()
    await vi.waitFor(() => expect(one.busy).toBe(true))
    // During a compaction: their words wait for it, and Tade's wait behind them.
    const asking = one.ask('what happened to tade-mobile?')
    await Promise.resolve()
    const telling = one.tell('A Sentry issue was seen 40 times.')
    finish()
    await compacting
    await asking
    await telling
    expect(said(adapter)).toHaveLength(1)
    expect(said(adapter)[0]).toContain('what happened to tade-mobile?')
    idle(adapter)
    await vi.waitFor(() => expect(said(adapter)).toHaveLength(2))
    expect(said(adapter)[1]).toContain('A Sentry issue was seen 40 times.')
  })

  it('says their unanswered words again, verbatim, after a compaction', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.ask('give tade-mobile its full scope')
    idle(adapter)
    // The turn ended having said nothing back: still unanswered.
    await one.compact()
    await vi.waitFor(() => expect(said(adapter)).toHaveLength(2))
    const again = said(adapter)[1] ?? ''
    expect(again).toContain('Still unanswered')
    expect(again).toContain('"give tade-mobile its full scope"')
  })

  it('says them again after a compaction its harness made by itself, into the turn it is on', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.askFrom('and the keywords too', yours)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'compacted' })
    await vi.waitFor(() => expect(said(adapter)).toHaveLength(2))
    expect(said(adapter)[1]).toContain('"and the keywords too"')
    expect(adapter.prompted[1]?.whenBusy).toBe('steer')
  })

  it('stops carrying their words once a turn has replied after them', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.ask('open a terminal for me')
    reply(adapter, 'Opened.')
    idle(adapter)
    await one.compact()
    await Promise.resolve()
    expect(said(adapter)).toHaveLength(1)
  })

  it('does not take a message begun before it read their words as the reply to them', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.tell('A watch found a red check on main.')
    // Writing, not on a tool: the message it finishes was begun before.
    await one.ask('and the terminal')
    reply(adapter, 'The red check is a flaky test.')
    idle(adapter)
    await one.compact()
    await vi.waitFor(() => expect(said(adapter).at(-1)).toContain('"and the terminal"'))
  })

  it('carries their unanswered words to the orchestrator started after it', async () => {
    const adapter = harness()
    const before = await start(adapter)
    await before.ask('the keywords request')
    await before.stop()
    const runDir = tmp('tade-first-run-')
    const after = await Orchestrator.start({
      home: tmp('tade-first-'),
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
      after: before,
    })
    started.push(after)
    await after.ask('hello again')
    expect(said(adapter).at(-1)).toContain('"the keywords request"')
  })

  it('holds what Tade tells it during any turn, and makes its words only as they are sent', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.tell('A watch found a red check on main.')
    let words: string | null = 'ten things wait on you'
    const sent: boolean[] = []
    const list = {
      ready: async () => {},
      take: () => words,
      settled: (ok: boolean) => sent.push(ok),
    }
    await one.tell(list)
    await one.tell('An agent finished app/web.')
    expect(said(adapter)).toHaveLength(1)
    words = 'one thing waits on you'
    idle(adapter)
    await vi.waitFor(() => expect(said(adapter)).toHaveLength(2))
    expect(said(adapter)[1]).toContain('one thing waits on you')
    expect(said(adapter)[1]).toContain('An agent finished app/web.')
    expect(said(adapter)[1]).not.toContain('ten things')
    await vi.waitFor(() => expect(sent).toEqual([true]))
    // Nothing left to say when its turn comes: nothing is sent, and it is free.
    await one.tell(list)
    words = null
    idle(adapter)
    await vi.waitFor(() => expect(sent).toEqual([true, true]))
    expect(said(adapter)).toHaveLength(2)
    expect(one.busy).toBe(false)
  })

  it('is free again after words that never reached its harness, so what Tade holds still goes', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const prompt = adapter.prompt.bind(adapter)
    adapter.prompt = async () => {
      throw new Error('the harness is away')
    }
    await expect(one.ask('are you there?')).rejects.toThrow('the harness is away')
    expect(one.busy).toBe(false)
    await expect(one.tell('A watch found a red check.')).rejects.toThrow('the harness is away')
    expect(one.busy).toBe(false)
    adapter.prompt = prompt
    await one.tell('The disk is low.')
    expect(said(adapter)).toHaveLength(1)
    expect(said(adapter)[0]).toContain('The disk is low.')
    // Whoever told the one that failed heard so, and has it: never said twice.
    expect(said(adapter)[0]).not.toContain('red check')
  })
})
