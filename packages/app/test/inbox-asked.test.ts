import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { eventTell, questionTold } from '../src/inbox.ts'

// An agent's `tade_ask` reaches the orchestrator at once: it answers what it
// can, and passes on what is the person's (`@tade/core`'s `waiting.ts`).

const asked = (detail: Record<string, unknown>, task: string | null = 'app/plan'): TadeEvent => ({
  seq: 1,
  ts: '2026-12-17T09:00:00.000Z',
  type: 'question_asked',
  urgency: 'blocking',
  task,
  lane: null,
  run: null,
  detail,
})

describe('a question an agent put', () => {
  it('is told to the orchestrator now, with its options and both ways on', () => {
    const said = eventTell(
      asked({
        id: 'q1',
        question: 'Fold or split?',
        options: ['fold', 'split'],
        to: 'orchestrator',
        by: 'agent',
      }),
      [],
    )
    expect(said).toContain(
      "app/plan's agent asks you, as q1: Fold or split? Options: 0. fold; 1. split.",
    )
    expect(said).toContain('tade_answer')
    expect(said).toContain('tade_ask and pass q1')
  })

  it('takes a key out of what the agent wrote, as a yes/no’s', () => {
    const said = questionTold(
      asked({ id: 'q2', question: 'Use sk-live-1234567890abcdef1234?', to: 'orchestrator' }),
      () => ['sk-live-1234567890abcdef1234'],
    )
    expect(said).not.toContain('sk-live-1234567890abcdef1234')
  })

  it('is not told when it is the person’s, or when it says nothing', () => {
    expect(questionTold(asked({ id: 'q3', question: 'A or B?', to: 'person' }))).toBeNull()
    expect(questionTold(asked({ id: 'q4', question: '', to: 'orchestrator' }))).toBeNull()
  })
})
