import {
  answeredFrom,
  askedIn,
  documentsIn,
  type EventInput,
  type TadeEvent,
  waitingItems,
} from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { inboxMethods } from '../src/host-inbox.ts'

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

  it('leaves a model comparison to the person rather than replacing or answering it', async () => {
    const id = 'model-advisor:medium:0123456789abcdef01234567'
    lines.push({
      seq: 1,
      ts: new Date(NOW).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: null,
      lane: null,
      run: null,
      detail: {
        id,
        by: 'tade',
        to: 'person',
        question: 'Switch the medium model?',
        options: ['Switch', 'Not now'],
      },
    })
    await expect(methods['inbox/answer']!({ id, answer: 'Switch', picked: 0 })).rejects.toThrow(
      /Only the person/,
    )
    await expect(
      methods['inbox/ask']!({ question: 'Let me choose', about: `asked:${id}` }),
    ).rejects.toThrow(/already in the person’s Inbox/)
    expect(askedIn(lines)[0]?.answered).toBeNull()
    expect(lines).toHaveLength(1)
  })

  it('refuses to answer a Tade Server surface proposal, leaving it to the person', async () => {
    const id = 'surface-proposal:0123456789abcdef01234567'
    lines.push({
      seq: 1,
      ts: new Date(NOW).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: null,
      lane: null,
      run: null,
      detail: {
        id,
        by: 'tade',
        to: 'person',
        question: 'Is this Slack account you?',
        options: ['Yes, it’s me', 'Not me'],
        proposal: 'p1',
      },
    })
    await expect(
      methods['inbox/answer']!({ id, answer: 'Yes, it’s me', picked: 0 }),
    ).rejects.toThrow('Only the person can answer this in their Inbox')
    expect(askedIn(lines)[0]?.answered).toBeNull()
    expect(lines).toHaveLength(1)
    expect(steered).toEqual([])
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
  let lines: TadeEvent[]
  let methods: ReturnType<typeof inboxMethods>
  const line = (type: TadeEvent['type'], task: string | null, detail: Record<string, unknown>) =>
    lines.push({
      seq: lines.length + 1,
      ts: new Date(NOW - 300_000 + lines.length * 1_000).toISOString(),
      type,
      urgency: 'notable',
      task,
      lane: null,
      run: null,
      detail,
    })

  beforeEach(() => {
    lines = []
    const append = async (input: EventInput): Promise<TadeEvent> => {
      line(input.type, input.task ?? null, input.detail ?? {})
      return lines.at(-1)!
    }
    const tade = {
      log: {
        append,
        read: async (filter: { types?: readonly string[] } = {}) =>
          lines.filter((one) => !filter.types || filter.types.includes(one.type)),
      },
      events: async (filter: { types?: readonly string[] } = {}) =>
        lines.filter((one) => !filter.types || filter.types.includes(one.type)),
      steerAgent: async () => {},
    }
    methods = inboxMethods(tade as unknown as Workbench, () => NOW)
  })

  const handed = (asked = '') =>
    line('document_ready', 'app/plan', {
      produces: '/h/plan.md',
      waits: true,
      ...(asked ? { asked } : {}),
    })
  const fold = () => waitingItems({ tasks: [], ...folded(lines), now: NOW })
  const summary = 'A is faster to ship; B avoids more outages. Choose B.'

  it('asks no executive summary for an HTML page, and keeps none', async () => {
    line('document_ready', 'app/plan', { produces: '/h/plan.html', waits: true, asked: 'A or B?' })
    await methods['inbox/ask']!({ question: 'yours', pass: 'doc:app/plan', options: ['A', 'B'] })
    expect(lines.at(-1)?.detail).not.toHaveProperty('executiveSummary')
    expect(fold()[0]?.brief ?? null).toBeNull()
  })

  it('carries the task of the document it names, by whatever name, as one item', async () => {
    handed()
    for (const about of ['document:app/plan', 'app/plan']) {
      lines = lines.filter((one) => one.type !== 'question_asked')
      await methods['inbox/ask']!({ question: 'Ship it?', options: ['yes', 'no'], about, summary })
      const asked = lines.at(-1)!
      expect(asked).toMatchObject({
        task: 'app/plan',
        detail: { about: 'doc:app/plan:/h/plan.md', executiveSummary: summary },
      })
      expect(fold()).toEqual([
        expect.objectContaining({ kind: 'document', task: 'app/plan', says: 'Ship it?' }),
      ])
    }
  })

  it('refuses an about that names nothing, listing what it could name, and writes nothing', async () => {
    handed()
    await expect(
      methods['inbox/ask']!({ question: 'Ship it?', about: 'document:app/elsewhere' }),
    ).rejects.toThrow(/names nothing that waits.*doc:app\/plan:\/h\/plan\.md/)
    expect(lines.filter((one) => one.type === 'question_asked')).toEqual([])
  })

  it('requires a summary before asking the person about a document, however it is named', async () => {
    handed('A or B?')
    for (const target of [{ about: 'app/plan' }, { pass: 'doc:app/plan' }]) {
      await expect(methods['inbox/ask']!({ question: 'Which?', ...target })).rejects.toThrow(
        "Include the document's executive summary",
      )
    }
    line('question_asked', 'app/plan', {
      id: 'q1',
      by: 'agent',
      to: 'orchestrator',
      question: 'Which?',
    })
    await expect(methods['inbox/ask']!({ pass: 'q1' })).rejects.toThrow('executive summary')
    expect(lines).toHaveLength(2)
    await methods['inbox/ask']!({ pass: 'q1', summary })
    expect(fold()[0]?.brief).toContain(summary)
  })

  it('puts a document’s own question once, by pass, and never a second beside it', async () => {
    handed('A or B?')
    await methods['inbox/ask']!({
      question: 'it is your call',
      pass: 'doc:app/plan',
      summary,
      options: ['A', 'B'],
      recommended: 1,
    })
    const items = fold()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'document',
      group: 'asks',
      says: 'A or B?',
      brief: expect.stringContaining(summary),
      options: ['A', 'B'],
      recommended: 1,
    })
    // A second question about it, or passing it again, is refused.
    await expect(
      methods['inbox/ask']!({ question: 'A or B, really?', about: 'doc:app/plan' }),
    ).rejects.toThrow('has a question on it already')
    await expect(methods['inbox/ask']!({ question: '', pass: 'doc:app/plan' })).rejects.toThrow(
      'has a question on it already',
    )
    expect(fold()).toHaveLength(1)
  })

  it('refuses to pass a document handed over with no question of its agent’s', async () => {
    handed()
    await expect(methods['inbox/ask']!({ question: '', pass: 'doc:app/plan' })).rejects.toThrow(
      'no question of its agent’s',
    )
  })

  it('records an answer that carries out the person’s line as theirs, and refuses one they never said', async () => {
    line('question_asked', 'app/x', {
      id: 'q9',
      question: 'Fold?',
      to: 'orchestrator',
      by: 'agent',
    })
    await expect(
      methods['inbox/answer']!({ id: 'q9', answer: 'fold', said: 'fold it please' }),
    ).rejects.toThrow('nothing the person has said lately')
    line('said', null, { text: 'Fold it please, and keep it small' })
    await methods['inbox/answer']!({ id: 'q9', answer: 'fold', said: 'fold it please' })
    expect(lines.at(-1)?.detail).toMatchObject({ said: 'Fold it please, and keep it small' })
  })
  // ipax's orchestrator could not close its own stale questions: it had no way
  // but answering them, which would have written an answer onto an item the
  // trace counts as the person's.
  describe('taking its own question back', () => {
    const own = async () => {
      await methods['inbox/ask']!({ question: 'Which model route?', options: ['A', 'B'] })
      return String(askedIn(lines).at(-1)?.id)
    }

    it('withdraws its own question with a reason, recording no answer as anybody’s', async () => {
      const id = await own()
      const said = await methods['inbox/withdraw']!({ id, reason: 'decided it myself: A' })
      expect(said).toContain('left the person’s Inbox')
      expect(lines.at(-1)).toMatchObject({
        type: 'question_withdrawn',
        detail: { id, withdrawing: 'decided it myself: A' },
      })
      // No answer, no pick, no said: nothing reads it as theirs.
      expect(lines.at(-1)?.detail).not.toHaveProperty('answer')
      expect(lines.at(-1)?.detail).not.toHaveProperty('said')
      expect(lines.some((one) => one.type === 'question_answered')).toBe(false)
      const [one] = askedIn(lines)
      expect(one?.answered).toBeNull()
      expect(one?.withdrawn).toMatchObject({ why: 'decided it myself: A' })
      expect(waitingItems({ tasks: [], ...folded(lines), now: NOW })).toEqual([])
      expect(answeredFrom(lines)).toEqual([])
      expect(await methods['inbox/list']!({})).toContain('No question waits on the person.')
      await expect(methods['inbox/withdraw']!({ id, reason: 'again' })).rejects.toThrow(
        'withdrawn already',
      )
      await expect(methods['inbox/answer']!({ id, answer: 'B' })).rejects.toThrow('withdrawn')
    })

    it('needs a reason', async () => {
      const id = await own()
      await expect(methods['inbox/withdraw']!({ id, reason: '  ' })).rejects.toThrow('say why')
      expect(askedIn(lines)[0]?.withdrawn ?? null).toBeNull()
    })

    it('refuses an agent’s question, passed on to the person or not', async () => {
      line('question_asked', 'app/x', {
        id: 'q1',
        question: 'Fold?',
        to: 'orchestrator',
        by: 'agent',
      })
      await expect(methods['inbox/withdraw']!({ id: 'q1', reason: 'moot' })).rejects.toThrow(
        'answer it with tade_answer',
      )
      line('question_asked', 'app/x', { id: 'q1', to: 'person', by: 'orchestrator' })
      await expect(methods['inbox/withdraw']!({ id: 'q1', reason: 'moot' })).rejects.toThrow(
        'theirs to answer, never yours to take back',
      )
      // And a withdrawal line written anyway is never read as one.
      line('question_withdrawn', 'app/x', { id: 'q1', withdrawing: 'forged' })
      expect(askedIn(lines)[0]?.answered).toBeNull()
      expect(askedIn(lines)[0]?.withdrawn).toBeUndefined()
      expect(waitingItems({ tasks: [], ...folded(lines), now: NOW })).toHaveLength(1)
    })

    it('never answers its own question to the person without their words', async () => {
      const id = await own()
      await expect(methods['inbox/answer']!({ id, answer: 'A', picked: 0 })).rejects.toThrow(
        'tade_ask_withdraw',
      )
      expect(askedIn(lines)[0]?.answered).toBeNull()
      line('said', null, { text: 'go with A' })
      await methods['inbox/answer']!({ id, answer: 'A', picked: 0, said: 'go with A' })
      expect(askedIn(lines)[0]?.answered).toMatchObject({ answer: 'A', by: 'orchestrator' })
    })
  })
})

/** The folds `waitingItems` takes, over these lines. */
function folded(lines: readonly TadeEvent[]) {
  return { documents: documentsIn(lines), asked: askedIn(lines) }
}
