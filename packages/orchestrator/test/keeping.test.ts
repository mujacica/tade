import type { Note, TadeEvent } from '@tade/core'
import { ConfigSchema } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { ORCHESTRATOR_RUN, Orchestrator } from '../src/orchestrator.ts'

// What the orchestrator was told, what its conversation holds, and making that
// conversation shorter without losing it — against a scripted harness, so what
// is under test is the bookkeeping and never a model.

const note = (text: string, by = 'you'): Note => ({
  text,
  scope: null,
  by,
  at: new Date().toISOString(),
})

/** A harness that takes Tade's tools as a server, and comes back to a conversation if asked to. */
function harness(over: { pins?: boolean; going?: boolean } = {}): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.capabilities.pins = over.pins ?? false
  if (over.pins) adapter.capabilities.why.pins = 'declares what a conversation was first told'
  adapter.hasConversation = async () => over.going ?? true
  return adapter
}

/** The line a window writes once it has started, saying what its conversation holds. */
const toldLine = (detail: Record<string, unknown>): TadeEvent =>
  ({
    seq: 1,
    ts: new Date().toISOString(),
    type: 'orchestrator_told',
    urgency: 'routine',
    task: null,
    lane: null,
    detail,
  }) as TadeEvent

describe('what the orchestrator was told, and what it holds', () => {
  const started: Orchestrator[] = []
  afterEach(async () => {
    for (const one of started.splice(0)) await one.stop()
  })

  const start = async (
    adapter: FakeAdapter,
    over: Partial<Parameters<typeof Orchestrator.start>[0]> = {},
  ) => {
    const runDir = tmp('tade-keeping-run-')
    const one = await Orchestrator.start({
      home: tmp('tade-keeping-'),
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

  it('tells the harness what it composed, and fingerprints it in three parts', async () => {
    const adapter = harness()
    const one = await start(adapter, { notes: [note('ship on fridays')] })
    expect(adapter.starts[0]?.extras?.instructions).toContain('You are Tade')
    const told = one.told?.told
    expect(Object.keys(told ?? {})).toEqual(['tools', 'instructions', 'notes'])
    // Another note changes none of it: notes are said in the conversation.
    const again = await start(harness(), { notes: [note('ship on fridays'), note('not mondays')] })
    expect(again.told?.told).toEqual(told)
  })

  it('holds whatever a harness that pins nothing is told at each launch', async () => {
    const before = (await start(harness(), { notes: [note('a')] })).told?.told
    const one = await start(harness({ pins: false }), {
      notes: [note('a'), note('b')],
      toldBefore: [toldLine({ ...before, holds: true })],
    })
    expect(one.told?.stale).toEqual([])
  })

  it('under a harness that pins, holds what it held — and a new note does not change that', async () => {
    const before = (await start(harness(), { notes: [note('a')] })).told?.told
    const one = await start(harness({ pins: true }), {
      notes: [note('a'), note('b')],
      toldBefore: [toldLine({ ...before, holds: true })],
    })
    expect(one.told?.stale).toEqual([])
    expect(one.told?.known).toBe(true)
    // What it was told did change, and that is still stale.
    const moved = await start(harness({ pins: true }), {
      config: ConfigSchema.parse({ approvals: { mode: 'policy' } }),
      toldBefore: [toldLine({ ...before, holds: true })],
    })
    expect(moved.told?.stale).toEqual(['instructions'])
  })

  it('cannot say what a pinned conversation holds when nothing was written down', async () => {
    const one = await start(harness({ pins: true }), { toldBefore: [] })
    expect(one.told?.stale).toEqual(['tools', 'instructions', 'notes'])
    expect(one.told?.known).toBe(false)
  })

  it('holds what a new conversation is told, pinned or not: it was told nothing before', async () => {
    const one = await start(harness({ pins: true, going: false }), { toldBefore: [] })
    expect(one.told?.stale).toEqual([])
  })

  it('compacts through its harness, holds what it was told after, and says how full it is', async () => {
    const adapter = harness({ pins: true })
    const one = await start(adapter, { toldBefore: [] })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'context', tokens: 170_000, percent: 85 })
    expect(one.context).toBe(85)
    await one.compact()
    expect(adapter.compacted).toEqual([ORCHESTRATOR_RUN])
    expect(one.context).toBe(12)
    expect(one.told?.stale).toEqual([])
    expect(one.busy).toBe(false)
  })

  it('forgets how full it was once compacted, where its harness says nothing new until a turn ends', async () => {
    // Pi Durable says how full it is only when a turn ends: an 80% kept past
    // the summary was compacted again on every beat of the window.
    const adapter = harness()
    adapter.afterCompact = null
    const one = await start(adapter)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'context', tokens: 160_000, percent: 80 })
    await one.compact()
    expect(one.context).toBeNull()
  })

  it('keeps how full it was when a compaction failed', async () => {
    const adapter = harness()
    const one = await start(adapter)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'context', tokens: 160_000, percent: 80 })
    adapter.compactFails = 'Not enough messages to compact.'
    await expect(one.compact()).rejects.toThrow('Not enough messages')
    expect(one.context).toBe(80)
  })

  it('never compacts across a turn', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.ask('where are we')
    await expect(one.compact()).rejects.toThrow('compacts only between turns')
    expect(adapter.compacted).toEqual([])
  })

  it('holds what is said while it compacts, and answers it once, after', async () => {
    const adapter = harness()
    const one = await start(adapter)
    // A compaction that takes a while, as Claude Code's does: it is over when the test says.
    let finish: () => void = () => {}
    const over = new Promise<void>((resolve) => {
      finish = resolve
    })
    adapter.compact = async (run) => {
      adapter.compacted.push(run)
      await over
      adapter.emit(run, { type: 'context', tokens: null, percent: 1 })
    }
    // A harness that answers what it is asked, and only once it is asked.
    adapter.prompt = async (run, message) => {
      adapter.prompted.push({ run, message })
      setTimeout(() => {
        adapter.emit(run, { type: 'turn_started' })
        adapter.emit(run, { type: 'message', text: `you said: ${message}` })
        adapter.emit(run, { type: 'turn_done', status: 'ok' })
        adapter.emit(run, { type: 'idle' })
      }, 5)
    }
    adapter.emit(ORCHESTRATOR_RUN, { type: 'context', tokens: 800_000, percent: 80 })
    const compacted = one.compact()
    const answer = one.askFor('show me the whole answer')
    await new Promise((resolve) => setTimeout(resolve, 30))
    // Nothing reached the harness behind the compaction, and it is still busy.
    expect(adapter.prompted).toEqual([])
    expect(one.busy).toBe(true)
    await expect(one.compact()).rejects.toThrow('compacts only between turns')
    finish()
    await compacted
    expect(await answer).toBe('you said: show me the whole answer')
    expect(adapter.prompted.map((said) => said.message)).toEqual(['show me the whole answer'])
    expect(adapter.compacted).toEqual([ORCHESTRATOR_RUN])
    expect(one.context).toBe(1)
    expect(one.busy).toBe(false)
  })

  it('says why a compaction failed, keeps what it did not do, and is free again', async () => {
    const adapter = harness({ pins: true })
    const one = await start(adapter, { toldBefore: [] })
    adapter.compactFails = 'Not enough messages to compact.'
    await expect(one.compact()).rejects.toThrow('Not enough messages to compact.')
    expect(one.told?.stale).toHaveLength(3)
    expect(one.busy).toBe(false)
  })
})

// Notes are said in the conversation, never in its instructions: those head
// every request, and a note there made a new prefix the whole conversation
// was written to the cache under again (`notesToSay`, `told.ts`).
describe('the notes the orchestrator is told', () => {
  const started: Orchestrator[] = []
  afterEach(async () => {
    for (const one of started.splice(0)) await one.stop()
  })

  const note = (text: string, at: string, by = 'you'): Note => ({ text, scope: null, by, at })
  const heardLine = (notes: readonly string[]): TadeEvent =>
    ({
      seq: 1,
      ts: new Date().toISOString(),
      type: 'orchestrator_heard',
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: { notes: [...notes] },
    }) as TadeEvent

  /** A notes file, what the journal wrote of what it heard, and a start over both. */
  const world = () => {
    let notes: Note[] = []
    const written: string[][] = []
    const runDir = tmp('tade-notes-run-')
    const home = tmp('tade-notes-')
    return {
      take: (one: Note) => {
        notes = [...notes, one]
      },
      // Retiring a note removes it, as taking one back does.
      retire: (text: string) => {
        notes = notes.filter((one) => one.text !== text)
      },
      forget: (text: string) => {
        notes = notes.filter((one) => one.text !== text)
      },
      written,
      start: async (adapter: FakeAdapter, now = Date.now()) => {
        const one = await Orchestrator.start({
          home,
          socket: '/nowhere.sock',
          runDir,
          cwd: runDir,
          config: ConfigSchema.parse({}),
          adapter,
          now,
          notes,
          recall: () => notes,
          heardBefore: written.length > 0 ? [heardLine(written.at(-1) ?? [])] : [],
          onHeard: (keys) => written.push([...keys]),
        })
        started.push(one)
        return one
      },
    }
  }
  const said = (adapter: FakeAdapter) => adapter.prompted.map((one) => one.message)

  it('keeps the system prompt byte for byte the same when a note arrives, and says the note once', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    const adapter = harness()
    const one = await here.start(adapter)
    const instructions = adapter.starts[0]?.extras?.instructions
    expect(instructions).not.toContain('ship on fridays')
    await one.ask('hello')
    here.take(note('never on mondays', '2026-12-02T10:00:00.000Z'))
    await one.ask('and now')
    await one.ask('and then')
    // What a start would be told now is the same bytes, a note later.
    const after = harness()
    await here.start(after)
    expect(after.starts[0]?.extras?.instructions).toBe(instructions)
    // Each note above the first thing said after it arrived, and never again.
    const [first, second, third] = said(adapter)
    expect(first).toContain('ship on fridays')
    expect(first?.indexOf('ship on fridays')).toBeLessThan(first?.indexOf('hello') ?? -1)
    expect(second).toContain('never on mondays')
    expect(second).not.toContain('ship on fridays')
    expect(third).toBe('and then')
  })

  it('says nothing again across a restart, and what arrived while it was closed', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    const first = harness()
    await (await here.start(first)).ask('hello')
    expect(here.written.at(-1)).toHaveLength(1)
    await started.pop()?.stop()
    here.take(note('never on mondays', '2026-12-02T10:00:00.000Z'))
    const second = harness()
    await (await here.start(second)).ask('hello again')
    const [again] = said(second)
    expect(again).toContain('never on mondays')
    expect(again).not.toContain('ship on fridays')
    await started.pop()?.stop()
    const third = harness()
    await (await here.start(third)).ask('and again')
    expect(said(third).at(-1)).not.toContain('never on mondays')
    expect(said(third).at(-1)).not.toContain('ship on fridays')
  })

  it('says a note it heard is retired, or taken back, once', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    here.take(note('use the staging db', '2026-12-01T11:00:00.000Z'))
    const adapter = harness()
    const one = await here.start(adapter)
    await one.ask('hello')
    here.retire('ship on fridays')
    here.forget('use the staging db')
    await one.ask('what changed')
    await one.ask('anything else')
    const [, changed, after] = said(adapter)
    expect(changed).toContain('retired or taken back, and no longer stand')
    expect(changed).toContain('ship on fridays')
    expect(changed).toContain('use the staging db')
    expect(after).toBe('anything else')
    expect(here.written.at(-1)).toEqual([])
  })

  it('says a retirement that happened while it was closed', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    await (await here.start(harness())).ask('hello')
    await started.pop()?.stop()
    here.retire('ship on fridays')
    const adapter = harness()
    await (await here.start(adapter)).ask('hello again')
    expect(said(adapter)[0]).toContain(
      'A note you were told before was retired or taken back while Tade was closed',
    )
  })

  it('says them all again after a compaction, whose summary holds none in its own words', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    const adapter = harness()
    const one = await here.start(adapter)
    await one.ask('hello')
    // Answered, so nothing of theirs is said again after it (`person-first.test.ts`).
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: 'Hello.' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await one.compact()
    expect(here.written.at(-1)).toEqual([])
    await one.ask('after')
    expect(said(adapter).at(-1)).toContain('ship on fridays')
  })

  it('says them all again after its harness compacted it by itself, which only the harness sees', async () => {
    const here = world()
    here.take(note('ship on fridays', '2026-12-01T10:00:00.000Z'))
    const adapter = harness()
    const one = await here.start(adapter)
    await one.ask('hello')
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: 'Hello.' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await one.ask('meanwhile')
    expect(said(adapter).at(-1)).toBe('meanwhile')
    adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: 'Yes.' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'compacted' })
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    expect(here.written.at(-1)).toEqual([])
    await one.ask('after')
    expect(said(adapter).at(-1)).toContain('ship on fridays')
  })

  it('does not say back a note it wrote itself while it runs', async () => {
    const here = world()
    const adapter = harness()
    const one = await here.start(adapter)
    here.take(
      note('they prefer short answers', new Date(Date.now() + 1_000).toISOString(), 'orchestrator'),
    )
    await one.ask('hello')
    expect(said(adapter)).toEqual(['hello'])
    // Heard all the same, so a restart does not say it either.
    expect(here.written.at(-1)).toHaveLength(1)
  })
})
