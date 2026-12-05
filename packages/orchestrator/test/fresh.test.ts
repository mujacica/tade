import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, FIRST_CONVERSATION, type Note, writeFreshStart } from '@tade/core'
import type { HistoryAsk, HistoryItem, HistoryPage } from '@tade/harnesses-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import {
  ORCHESTRATOR_RUN,
  Orchestrator,
  orchestratorAnswer,
  orchestratorHistory,
} from '../src/orchestrator.ts'

// A fresh conversation, against a scripted harness: which session it talks in,
// what it is told first, what the one ending hands over, and the one before
// still read back after it.

const note = (text: string): Note => ({
  text,
  scope: null,
  by: 'you',
  at: '2026-12-01T10:00:00.000Z',
})

const SUMMARY = [
  '## Open questions to the person',
  '- tade/payments: staging or production db?',
  '## Decisions awaiting the person',
  'None',
  '## Agents waiting on an answer',
  '- tade/payments, on the db question',
].join('\n')

function harness(going: boolean): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.hasConversation = async () => going
  return adapter
}

describe('the orchestrator going on in a fresh conversation', () => {
  const started: Orchestrator[] = []
  afterEach(async () => {
    for (const one of started.splice(0)) await one.stop()
  })

  const start = async (
    adapter: FakeAdapter,
    over: Partial<Parameters<typeof Orchestrator.start>[0]> = {},
  ) => {
    const runDir = tmp('tade-fresh-run-')
    const one = await Orchestrator.start({
      home: tmp('tade-fresh-'),
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
      ...over,
    })
    started.push(one)
    return one
  }

  it('talks in the conversation it is given, and is told what was carried before every note, once', async () => {
    const adapter = harness(false)
    const one = await start(adapter, {
      session: 'tade/orchestrator/2',
      carried: `Tade started this conversation fresh.\n\n${SUMMARY}`,
      notes: [note('ship on fridays')],
    })
    expect(one.session).toBe('tade/orchestrator/2')
    expect(adapter.starts[0]?.task).toBe('tade/orchestrator/2')
    // Never in its instructions, which head every request.
    expect(adapter.starts[0]?.extras?.instructions).not.toContain('staging or production')
    await one.ask('hello')
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await one.ask('and then')
    const [first, second] = adapter.prompted.map((one) => one.message)
    expect(first?.indexOf('staging or production')).toBeGreaterThanOrEqual(0)
    expect(first?.indexOf('staging or production')).toBeLessThan(
      first?.indexOf('ship on fridays') ?? -1,
    )
    expect(first?.indexOf('ship on fridays')).toBeLessThan(first?.indexOf('hello') ?? -1)
    expect(second).toBe('and then')
  })

  it('is not told it again where its conversation has begun, which holds it already', async () => {
    const adapter = harness(true)
    const one = await start(adapter, { session: 'tade/orchestrator/2', carried: SUMMARY })
    await one.ask('hello')
    expect(adapter.prompted[0]?.message).not.toContain('staging or production')
  })

  it('talks in its first conversation where it is given none', async () => {
    const adapter = harness(true)
    expect((await start(adapter)).session).toBe(FIRST_CONVERSATION)
    expect(adapter.starts[0]?.task).toBe(FIRST_CONVERSATION)
  })

  it('hands over the last thing it said, as a turn of its own between turns', async () => {
    const adapter = harness(true)
    const one = await start(adapter)
    const handing = one.handOver('write the summary', 5_000)
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(1))
    expect(adapter.prompted[0]?.message).toContain('write the summary')
    expect(one.busy).toBe(true)
    // What it said before reaching for a tool is not the summary.
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: 'Let me look at the queue first.' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: SUMMARY })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    expect(await handing).toBe(SUMMARY)
    expect(one.busy).toBe(false)
  })

  it('holds what is said meanwhile until it has handed over, rather than steering it in', async () => {
    const adapter = harness(true)
    const one = await start(adapter)
    const handing = one.handOver('write the summary', 5_000)
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(1))
    const asked = one.ask('are you there?')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(adapter.prompted).toHaveLength(1)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: SUMMARY })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await handing
    await asked
    expect(adapter.prompted.at(-1)?.message).toBe('are you there?')
  })

  it('has no summary to hand over where it said nothing, or could not finish', async () => {
    const adapter = harness(true)
    const one = await start(adapter)
    const quiet = one.handOver('write the summary', 5_000)
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(1))
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await expect(quiet).rejects.toThrow('it said nothing')
    const failed = one.handOver('write the summary', 5_000)
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(2))
    adapter.emit(ORCHESTRATOR_RUN, { type: 'problem', text: 'overloaded' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await expect(failed).rejects.toThrow('overloaded')
    const late = one.handOver('write the summary', 30)
    await expect(late).rejects.toThrow('had not written one')
  })

  it('measures its record where its harness keeps one Tade can name, and never guesses', async () => {
    const adapter = harness(true)
    expect(await (await start(adapter)).recordBytes()).toBeNull()
    const keeps = harness(true)
    const record = join(tmp('tade-fresh-record-'), 'record.jsonl')
    writeFileSync(record, 'x'.repeat(1234))
    keeps.capabilities.conversation = { replicate: true }
    const asked: string[] = []
    Object.assign(keeps, {
      conversation: {
        format: {},
        recordFor: async (task: string) => {
          asked.push(task)
          return record
        },
        take: async () => {},
        reload: async () => {},
      },
    })
    const one = await start(keeps, { session: 'tade/orchestrator/3' })
    expect(await one.recordBytes()).toBe(1234)
    expect(asked).toEqual(['tade/orchestrator/3'])
  })
})

describe('the conversations before, read back', () => {
  const item = (text: string): HistoryItem => ({ kind: 'said', text }) as unknown as HistoryItem

  it('pages from the conversation it talks in back into the one before, which is kept', async () => {
    const home = tmp('tade-fresh-history-')
    await writeFreshStart(home, {
      session: 'tade/orchestrator/2',
      from: FIRST_CONVERSATION,
      began: '2026-12-04T10:00:00.000Z',
      why: 'size',
      summary: SUMMARY,
    })
    const adapter = new FakeAdapter()
    const pages: Record<string, HistoryPage[]> = {
      'tade/orchestrator/2': [{ items: [item('fresh')], earlier: null }],
      [FIRST_CONVERSATION]: [
        { items: [item('old, newer page')], earlier: 'p1' },
        { items: [item('old, oldest page')], earlier: null },
      ],
    }
    const asks: { task: string; ask: HistoryAsk }[] = []
    Object.assign(adapter, {
      history: async (task: string, _cwd: string, ask: HistoryAsk) => {
        asks.push({ task, ask })
        const all = pages[task] ?? []
        return (ask.before ? all[1] : all[0]) ?? { items: [], earlier: null }
      },
      callAnswer: async (task: string, _cwd: string, call: string) =>
        task === FIRST_CONVERSATION && call === 'c1' ? { ok: true, text: 'old answer' } : null,
    })
    const read = orchestratorHistory({ home, runDir: home, cwd: home, adapter } as never)
    const newest = await read({ limit: 10 })
    expect(newest.items).toEqual([item('fresh')])
    const before = await read({ limit: 10, before: newest.earlier })
    expect(before.items).toEqual([item('old, newer page')])
    const oldest = await read({ limit: 10, before: before.earlier })
    expect(oldest.items).toEqual([item('old, oldest page')])
    expect(oldest.earlier).toBeNull()
    expect(asks.map((one) => one.task)).toEqual([
      'tade/orchestrator/2',
      FIRST_CONVERSATION,
      FIRST_CONVERSATION,
    ])
    expect(asks[2]?.ask.before).toBe('p1')
    // A call in the conversation before is still answered.
    const answer = orchestratorAnswer({ home, runDir: home, cwd: home, adapter } as never)
    expect(await answer('c1')).toEqual({ ok: true, text: 'old answer' })
  })
})
