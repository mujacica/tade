import { describe, expect, it } from 'vitest'
import { describeEvent } from '../src/attention.ts'
import { composeAgentPrompt } from '../src/compose.ts'
import { DEFAULT_URGENCY, type TadeEvent } from '../src/events.ts'
import { FEED_TYPES } from '../src/feeds.ts'
import { describeWork, summariseWork } from '../src/summary.ts'

// The person answering an agent in its own lane (`person_answered`): what its
// agent is told to do about it where its harness cannot say so, and how the
// line reads back. Both ways the line is written are tested in the workbench
// (`person-answered.test.ts`); what the orchestrator is told, in the app's
// `inbox.test.ts`; what it does to a document waiting on the person, there too.

const base = {
  task: 'shop/refunds',
  project: 'shop',
  worktree: '/src/shop',
  root: '/src/shop',
  intent: 'retry refunds once',
  branch: 'main',
  context: null,
}

describe('an agent told about answers given in its own terminal', () => {
  const line = (told: string) =>
    told.split('\n').filter((one) => one.includes('tade_person_answered'))

  it('is told to say so where its harness cannot tell Tade', () => {
    expect(line(composeAgentPrompt({ ...base, canSayDone: true }))).toEqual([
      '- The person may answer you directly in your terminal instead of through Tade: when they do — an answer, an approval, new instructions — call tade_person_answered with their words exactly, so the orchestrator stops treating your question as open. Never for a message Tade passed on to you.',
    ])
  })

  it('is told nothing where its harness hears it typed, or it has no tools of Tade’s', () => {
    expect(line(composeAgentPrompt({ ...base, canSayDone: true, heardTyped: true }))).toEqual([])
    expect(line(composeAgentPrompt(base))).toEqual([])
  })
})

describe('a person_answered line', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 16, 9, n)).toISOString()
  const line = (n: number, type: TadeEvent['type'], detail: Record<string, unknown> = {}) =>
    ({
      seq: n,
      ts: at(n),
      type,
      urgency: DEFAULT_URGENCY[type],
      task: 'shop/plan',
      lane: null,
      run: 'r1',
      detail,
    }) as TadeEvent

  it('ends the wait on a document its agent handed over, and says it was answered', () => {
    const asked = [line(1, 'document_ready', { produces: 'plan.md', asked: 'A or B?' })]
    const now = Date.parse(at(5))
    expect(summariseWork(asked, 'shop/plan', now).waiting).toBe(
      'a decision about its document: A or B?',
    )
    const answered = [...asked, line(2, 'person_answered', { words: 'B', how: 'lane' })]
    const summary = summariseWork(answered, 'shop/plan', now)
    expect(summary.waiting).toBeNull()
    expect(describeWork(summary, now)).toContain('The person answered it in its own lane.')
  })

  it('is said without the words, makes no sound, and travels with the task', () => {
    const one = line(1, 'person_answered', { words: 'the secret plan', how: 'lane' })
    expect(describeEvent(one)).not.toContain('secret')
    expect(DEFAULT_URGENCY.person_answered).toBe('routine')
    expect(FEED_TYPES).toContain('person_answered')
  })
})
