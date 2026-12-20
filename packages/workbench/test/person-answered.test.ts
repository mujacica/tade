import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { documentsIn, type EventInput, producesPath, type TadeEvent } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool, documentReady } from '../src/agent-tools.ts'
import { EventLog } from '../src/events.ts'
import {
  ANSWER_KEPT,
  PERSON_ANSWERED,
  personAnswered,
  plainWords,
  sameWords,
} from '../src/person-answered.ts'
import { taskFilePath } from '../src/tasks.ts'
import { WorkerSupervisor } from '../src/workers.ts'
import { FakeAdapter, logged, setup, until, WORKTREE } from './workers-harness.ts'

// The person answering an agent in its own lane, both ways it reaches the
// journal: derived, from a harness that tells Tade it was typed there
// (`typed_in_lane`), and told, by the agent itself (`tade_person_answered`)
// where the harness cannot. And the one thing both must never do: take Tade's
// own words — an opening, a steer — for the person's.

/** A journal held in memory, as `agent-tools.test.ts` keeps one. */
function memoryLog() {
  const lines: TadeEvent[] = []
  const append = async (input: EventInput): Promise<TadeEvent> => {
    const line: TadeEvent = {
      seq: lines.length + 1,
      ts: new Date(Date.UTC(2026, 11, 16, 9, lines.length)).toISOString(),
      type: input.type,
      urgency: input.urgency ?? 'notable',
      task: input.task ?? null,
      lane: null,
      run: input.run ?? null,
      detail: input.detail ?? {},
    }
    lines.push(line)
    return line
  }
  return { lines, log: { read: async () => [...lines], append } }
}

describe('tade_person_answered, where the harness cannot tell', () => {
  let home: string
  beforeEach(() => {
    home = tmp('tade-answered-home-')
  })

  it('writes the person’s words down verbatim, as its agent’s word', async () => {
    const { lines, log } = memoryLog()
    const said = await answerAgentTool({ home, log }, {
      run: 'r1',
      task: 'app/refunds',
      tool: PERSON_ANSWERED,
      input: { words: '  Option B — but keep the old  endpoint ', asked: 'A or B?' },
    } as never)
    expect(said).toContain('Tade has it')
    expect(lines.map((one) => [one.type, one.task, one.run, one.detail])).toEqual([
      [
        'person_answered',
        'app/refunds',
        'r1',
        // Trimmed at the ends and nothing else: the inner double space stays.
        { words: 'Option B — but keep the old  endpoint', how: 'agent', asked: 'A or B?' },
      ],
    ])
  })

  it('refuses, by throwing, a call with no words and a chat', async () => {
    const { lines, log } = memoryLog()
    const call = (task: string, input: Record<string, unknown>) =>
      answerAgentTool({ home, log }, { run: 'r1', task, tool: PERSON_ANSWERED, input } as never)
    await expect(call('app/refunds', { words: '   ' })).rejects.toThrow(/word for word/)
    await expect(call('app/refunds', {})).rejects.toThrow(/word for word/)
    await expect(call('chats/3', { words: 'yes' })).rejects.toThrow(/chat/)
    expect(lines).toEqual([])
  })

  it('keeps a long answer’s start and says how long it was', async () => {
    const { lines, log } = memoryLog()
    const words = 'x'.repeat(ANSWER_KEPT + 10)
    expect(await personAnswered(log, { task: 'app/a', run: null, words, how: 'lane' })).toBe(true)
    expect(String(lines[0]?.detail.words)).toHaveLength(ANSWER_KEPT)
    expect(lines[0]?.detail.clipped).toBe(ANSWER_KEPT + 10)
  })
})

describe('a document waiting on the person, answered in its lane', () => {
  it('is decided by their words, and never approved', async () => {
    const home = tmp('tade-answered-doc-')
    const task = 'app/plan'
    const path = taskFilePath(home, task)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      `project: app\nintent_spoken: plan it\ncreated: 2026-12-16T09:00:00.000Z\nproduces: plan.md\n`,
    )
    const doc = producesPath(home, task, 'plan.md')
    mkdirSync(dirname(doc), { recursive: true })
    writeFileSync(doc, '## Summary\nTwo ways to proceed.\nRecommend B.\nChoose A or B.\n')
    const { lines, log } = memoryLog()
    await documentReady({ home, log }, { run: 'r1', task, input: { ask: 'A or B?' } })
    expect(documentsIn(lines)[0]?.triaged).toBeNull()

    await personAnswered(log, { task, run: 'r1', words: 'B, please', how: 'lane' })
    const [one] = documentsIn(lines)
    expect(one?.triaged).toMatchObject({ by: 'person', decided: 'B, please', approved: false })
  })

  it('is not decided by an answer before it was handed over', async () => {
    const home = tmp('tade-answered-doc-')
    const task = 'app/plan'
    const path = taskFilePath(home, task)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      `project: app\nintent_spoken: plan it\ncreated: 2026-12-16T09:00:00.000Z\nproduces: plan.md\n`,
    )
    const doc = producesPath(home, task, 'plan.md')
    mkdirSync(dirname(doc), { recursive: true })
    writeFileSync(doc, '## Summary\nTwo ways to proceed.\nRecommend B.\nChoose A or B.\n')
    const { lines, log } = memoryLog()
    await personAnswered(log, { task, run: 'r1', words: 'go on', how: 'lane' })
    await documentReady({ home, log }, { run: 'r1', task, input: { ask: 'A or B?' } })
    expect(documentsIn(lines)[0]?.triaged).toBeNull()
  })
})

describe('words typed in a lane, as a harness that can tell says them', () => {
  let close: (() => Promise<void>) | null = null
  afterEach(async () => {
    await close?.()
    close = null
  })
  const typed = (adapter: FakeAdapter) => {
    ;(adapter.capabilities as { typed?: boolean }).typed = true
  }

  it('are written down as the person answering, verbatim', async () => {
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    typed(adapter)
    adapter.emit('r1', { type: 'typed_in_lane', words: 'yes, ship it' })
    await until(async () => (await logged(log, 'person_answered')).length > 0)
    const [line] = await logged(log, 'person_answered')
    expect([line?.task, line?.run, line?.detail]).toEqual([
      'app/refunds',
      'r1',
      { words: 'yes, ship it', how: 'lane' },
    ])
  })

  it('are never Tade’s own: its opening and its steers are not the person', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    typed(adapter)
    await supervisor.steer('r1', 'The person says: use `/v2` for the refund call')
    // The opening `setup` gave it, the steer as its harness may spell it, and then the person.
    adapter.emit('r1', { type: 'typed_in_lane', words: 'fix the refund flow' })
    adapter.emit('r1', {
      type: 'typed_in_lane',
      words: 'The person says:  use /v2 for the refund call\n[Image: /tmp/a.png]',
    })
    adapter.emit('r1', { type: 'typed_in_lane', words: 'actually, use v3' })
    await until(async () => (await logged(log, 'person_answered')).length > 0)
    // Signals are handled in order, so the last one written means the two before were heard.
    expect((await logged(log, 'person_answered')).map((one) => one.detail.words)).toEqual([
      'actually, use v3',
    ])
  })

  it('put away a form the person closed in its lane, which no hook says', async () => {
    const { log, supervisor, adapter } = await setup('bypass')
    close = () => log.close()
    typed(adapter)
    const asks = 'Which refund flow?'
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', {
      type: 'tool_call',
      callId: 'q1',
      tool: 'AskUserQuestion',
      input: {},
      asks,
    })
    await until(() => supervisor.upInLaneOf('r1')?.asks === asks)
    // Escape in its lane runs no hook; what they type next is the first word of it.
    adapter.emit('r1', { type: 'typed_in_lane', words: 'never mind, do the old one' })
    await until(() => supervisor.upInLaneOf('r1') === null)
    await until(async () => (await logged(log, 'person_answered')).length > 0)
  })

  it('are not heard from a harness that does not declare it can tell', async () => {
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    adapter.emit('r1', { type: 'typed_in_lane', words: 'yes' })
    // A line written after it, by the same ordered handling, says it was heard and dropped.
    adapter.emit('r1', { type: 'failed', error: 'marker' })
    await until(async () => (await logged(log, 'failed')).length > 0)
    expect(await logged(log, 'person_answered')).toEqual([])
  })
})

describe('tade_person_answered, through the supervisor', () => {
  it('is refused for words Tade itself passed on, and taken for the person’s', async () => {
    const log = await EventLog.open({ path: join(tmp('tade-answered-'), 'events.jsonl') })
    try {
      const adapter = new FakeAdapter()
      const reached: string[] = []
      const supervisor = new WorkerSupervisor({
        home: tmp('tade-answered-home-'),
        adapter,
        log,
        approvals: { mode: 'bypass' },
        onExtensionCall: async (call) => {
          reached.push(String(call.input.words))
          return 'taken'
        },
      })
      await supervisor.start({ run: 'r1', task: 'app/refunds', cwd: WORKTREE, prompt: '' })
      await supervisor.steer('r1', 'please rename the refund endpoint to v2')
      const call = (callId: string, words: string) =>
        adapter.emit('r1', {
          type: 'extension_call',
          callId,
          tool: PERSON_ANSWERED,
          input: { words },
        })
      call('c1', 'please rename the refund endpoint to v2')
      call('c2', 'and keep the old one for a week')
      await until(() => adapter.answers.length === 2)
      const [steered, theirs] = adapter.answers
      expect(steered?.ok).toBe(false)
      expect(steered?.text).toMatch(/passed on to you/)
      expect(theirs).toMatchObject({ ok: true, text: 'taken' })
      expect(reached).toEqual(['and keep the old one for a week'])
    } finally {
      await log.close()
    }
  })
})

describe('telling Tade’s words from the person’s', () => {
  it('reads them the same however they were spaced or kept words', () => {
    expect(plainWords('  `/v2` is\n\nbroken ')).toBe('/v2 is broken')
  })

  it('counts Tade’s words inside what was heard, and only past a short answer', () => {
    expect(sameWords('yes', 'yes')).toBe(true)
    expect(sameWords('yes', 'yes, and also no')).toBe(false)
    const steer = 'please rename the refund endpoint'
    expect(sameWords(steer, `${steer} [Image: /tmp/a.png]`)).toBe(true)
    expect(sameWords('', 'anything')).toBe(false)
  })

  it('counts what was heard inside Tade’s words only where an agent quoted them', () => {
    const steer = 'please rename the refund endpoint and keep the old one'
    // Typed in the lane, a short answer that happens to be part of a long steer is still theirs.
    expect(sameWords(steer, 'rename the refund endpoint')).toBe(false)
    expect(sameWords(steer, 'rename the refund endpoint', true)).toBe(true)
    expect(sameWords(steer, 'the old one', true)).toBe(false)
  })
})
