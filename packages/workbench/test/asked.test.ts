import { askedIn, type EventInput, type TadeEvent, waitingItems } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { answerAgentTool } from '../src/agent-tools.ts'
import { ASK, askedByAgent } from '../src/asked.ts'

// An agent's `tade_ask`: a `question_asked` for the orchestrator, an Inbox item
// "with Tade" until it answers or passes it on (`@tade/core`'s `waiting.ts`).

function memoryLog() {
  const lines: TadeEvent[] = []
  const append = async (input: EventInput): Promise<TadeEvent> => {
    const line: TadeEvent = {
      seq: lines.length + 1,
      ts: new Date(Date.UTC(2026, 11, 17, 9, lines.length)).toISOString(),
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
  return { lines, log: { append } }
}

describe('tade_ask, from an agent', () => {
  it('puts its question to the orchestrator, with the options and the one it would choose', async () => {
    const { lines, log } = memoryLog()
    const said = await answerAgentTool({ home: '/nowhere', log }, {
      run: 'r1',
      task: 'app/plan',
      tool: ASK,
      input: { question: 'Fold or split?', options: ['fold', ' split ', ''], recommended: 1 },
    } as never)
    expect(said).toContain('Stop here and wait')
    expect(lines[0]).toMatchObject({
      type: 'question_asked',
      task: 'app/plan',
      urgency: 'blocking',
      detail: {
        question: 'Fold or split?',
        options: ['fold', 'split'],
        recommended: 1,
        to: 'orchestrator',
        by: 'agent',
      },
    })
    const [item] = waitingItems({
      tasks: [],
      asked: askedIn(lines),
      now: Date.UTC(2026, 11, 17, 10),
    })
    expect(item).toMatchObject({ kind: 'asked', owner: 'orchestrator', group: 'tade' })
  })

  it('keeps the details apart, and the document its words name', async () => {
    const { lines, log } = memoryLog()
    await answerAgentTool({ home: '/nowhere', log }, {
      ...{ run: 'r1', task: 'app/plan', tool: ASK },
      input: { question: 'Fold or split?', details: ' Both are drawn. ' },
    } as never)
    expect(lines[0]?.detail).toMatchObject({
      question: 'Fold or split?',
      details: 'Both are drawn.',
    })
    // Nothing is there by any name it gave, so it is tied to nothing.
    expect(lines[0]?.detail).not.toHaveProperty('document')
  })

  it('drops a recommendation it cannot point at', async () => {
    const { lines, log } = memoryLog()
    await askedByAgent(
      log,
      { run: 'r1', task: 'app/plan', input: { question: 'Go?', recommended: 3 } },
      () => 'q9',
    )
    expect(lines[0]?.detail).toEqual({ id: 'q9', question: 'Go?', to: 'orchestrator', by: 'agent' })
  })

  it('refuses, by throwing, a question with no words and one in a chat', async () => {
    const { lines, log } = memoryLog()
    await expect(
      askedByAgent(log, { run: 'r1', task: 'app/plan', input: { question: ' ' } }),
    ).rejects.toThrow('say the question')
    await expect(
      askedByAgent(log, { run: 'r1', task: 'chats/3', input: { question: 'Go?' } }),
    ).rejects.toThrow('conversation with the person')
    await expect(
      askedByAgent(log, { run: 'r1', task: 'here/k7f2', input: { question: 'Go?' } }),
    ).rejects.toThrow('conversation with the person')
    expect(lines).toEqual([])
  })
})
