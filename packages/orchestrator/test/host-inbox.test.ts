import { askedIn, type EventInput, type TadeEvent, waitingItems } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { aboutTask, inboxMethods } from '../src/host-inbox.ts'

// The `ToolHost` methods behind `tade_ask`, `tade_answer` and `tade_inbox`,
// over a journal held in memory: a question is a line, what is open is the
// fold over the lines, and the orchestrator's answer is written as its own and
// told to the agent that asked.

const NOW = Date.parse('2026-12-17T09:00:00Z')

describe('the questions the orchestrator reaches', () => {
  let lines: TadeEvent[]
  let steered: { task: string; message: string }[]
  let methods: ReturnType<typeof inboxMethods>

  beforeEach(() => {
    lines = []
    steered = []
    const append = async (input: EventInput): Promise<TadeEvent> => {
      const line: TadeEvent = {
        seq: lines.length + 1,
        ts: new Date(NOW - 60_000 + lines.length * 1_000).toISOString(),
        type: input.type,
        urgency: input.urgency ?? 'notable',
        task: input.task ?? null,
        lane: null,
        run: null,
        detail: input.detail ?? {},
      }
      lines.push(line)
      return line
    }
    const tade = {
      log: { append },
      events: async (filter: { types?: readonly string[] } = {}) =>
        lines.filter((one) => !filter.types || filter.types.includes(one.type)),
      steerAgent: async (task: string, message: string) => {
        steered.push({ task, message })
      },
    }
    methods = inboxMethods(tade as unknown as Workbench, () => NOW)
  })

  /** An agent's question, as its tool writes it: to the orchestrator first. */
  const agentAsks = () =>
    lines.push({
      seq: lines.length + 1,
      ts: new Date(NOW - 120_000).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: 'app/plan',
      lane: null,
      run: null,
      detail: {
        id: 'q1',
        question: 'Fold or split?',
        options: ['fold', 'split'],
        to: 'orchestrator',
        by: 'agent',
      },
    })

  it('puts a question to the person as an item with its options and the one recommended', async () => {
    const said = await methods['inbox/ask']!({
      question: 'Which direction?',
      options: ['A', 'B'],
      recommended: 1,
    })
    expect(said).toContain('waits in the person’s Inbox')
    const [one] = askedIn(lines)
    expect(one).toMatchObject({
      to: 'person',
      by: 'orchestrator',
      options: ['A', 'B'],
      recommended: 1,
    })
    const [item] = waitingItems({ tasks: [], asked: askedIn(lines), now: NOW })
    expect(item).toMatchObject({ kind: 'asked', owner: 'person', says: 'Which direction?' })
  })

  it('answers an agent’s question as its own, and tells the agent', async () => {
    agentAsks()
    const said = await methods['inbox/answer']!({ id: 'q1', answer: 'fold', picked: 0 })
    expect(said).toContain('told to app/plan')
    expect(lines.at(-1)).toMatchObject({
      type: 'question_answered',
      detail: { id: 'q1', answer: 'fold', picked: 0, by: 'orchestrator' },
    })
    expect(steered).toEqual([
      { task: 'app/plan', message: 'Your question "Fold or split?" is answered: fold' },
    ])
    await expect(methods['inbox/answer']!({ id: 'q1', answer: 'split' })).rejects.toThrow(
      'answered already',
    )
  })

  it('passes an agent’s question to the person with its reason', async () => {
    agentAsks()
    await methods['inbox/ask']!({ question: 'it is a taste call', pass: 'q1' })
    const [one] = askedIn(lines)
    expect(one).toMatchObject({
      id: 'q1',
      to: 'person',
      why: 'it is a taste call',
      question: 'Fold or split?',
    })
    await expect(methods['inbox/ask']!({ question: 'again', pass: 'q1' })).rejects.toThrow(
      'the person’s already',
    )
  })

  it('refuses a question with no words, and one that is not there', async () => {
    await expect(methods['inbox/ask']!({ question: ' ' })).rejects.toThrow('say the question')
    await expect(methods['inbox/answer']!({ id: 'nope', answer: 'x' })).rejects.toThrow(
      'no question nope',
    )
  })

  it('lists what is put to it, what waits on the person, and what was answered', async () => {
    agentAsks()
    await methods['inbox/ask']!({
      question: 'Which direction?',
      options: ['A', 'B'],
      recommended: 0,
    })
    const said = await methods['inbox/list']!({})
    expect(said).toContain('Put to you')
    expect(said).toContain(
      "[q1] app/plan's agent asked you, 2 min ago: Fold or split? Options: 0. fold; 1. split.",
    )
    expect(said).toContain('Waiting on the person')
    expect(said).toContain('0. A (recommended)')
  })
})

describe('what a question is about', () => {
  it('is put on the task of the proposal or document it names, by any name a document goes by', () => {
    expect(aboutTask('proposal:app/x')).toBe('app/x')
    expect(aboutTask('doc:app/plan')).toBe('app/plan')
    expect(aboutTask('doc:app/plan:/h/plan.md')).toBe('app/plan')
    expect(aboutTask('document:app/plan')).toBe('app/plan')
    expect(aboutTask('asked:q1')).toBeNull()
    expect(aboutTask('')).toBeNull()
  })
})
