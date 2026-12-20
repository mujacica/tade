import { describe, expect, it } from 'vitest'
import { decisionBrief } from '../src/decision-brief.ts'
import type { TadeEvent } from '../src/events.ts'
import { documentsIn } from '../src/produces.ts'
import { askedIn, waitingItems } from '../src/waiting.ts'

const NOW = Date.parse('2026-12-20T12:00:00Z')
const event = (type: string, detail: Record<string, unknown>, seq: number): TadeEvent =>
  ({
    seq,
    ts: new Date(NOW - (10 - seq) * 60_000).toISOString(),
    type,
    urgency: 'blocking',
    task: 'app/plan',
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('a document decision brief', () => {
  it('reads an explicit recommendation from the document and states the ordinary responses', () => {
    const brief = decisionBrief({
      text: '# Plan\n\nThe cache is stale.\n\n## Recommendation\nRebuild the index nightly.',
    })
    expect(brief).toContain('Recommendation: Rebuild the index nightly.')
    expect(brief).toContain('Accept approves and starts work waiting for approval')
    expect(brief).toContain('Reject records nothing follows')
    expect(brief.split('\n')).toHaveLength(2)
  })

  it('does not invent a recommendation or an agent option', () => {
    const brief = decisionBrief({ text: 'The cache is stale.' }, [
      'Rebuild nightly',
      'Fix in place',
    ])
    expect(brief).toContain('Document: The cache is stale.')
    expect(brief).toContain('Each option below is recorded as your answer')
    expect(brief).not.toContain('Accept approves')
    expect(brief).not.toContain('Reject records')
  })

  it('does not call a neutral summary heading a recommendation', () => {
    const brief = decisionBrief({ text: '# Summary\nThe cache is stale.' })
    expect(brief).toContain('Document: The cache is stale.')
    expect(brief).not.toContain('Recommendation:')
  })

  it('labels the completion summary as a fallback, not as the document itself', () => {
    expect(decisionBrief({ summary: 'The agent finished the audit' })).toContain(
      'Agent’s summary: The agent finished the audit',
    )
  })

  it('feeds the bounded document piece and the joined question into the one waiting fold', () => {
    const ready = event('document_ready', { produces: '/h/plan.md', asked: 'A or B?' }, 1)
    const asked = event(
      'question_asked',
      {
        id: 'q1',
        question: 'Which should be built?',
        options: ['A', 'B'],
        recommended: 0,
        about: 'doc:app/plan',
        to: 'person',
      },
      2,
    )
    const events = [ready, asked]
    const key = 'doc:app/plan:/h/plan.md'
    const [item] = waitingItems({
      tasks: [],
      documents: documentsIn(events),
      asked: askedIn(events),
      documentText: new Map([[key, '## Recommendation\nChoose A.']]),
      now: NOW,
    })
    expect(item?.brief).toContain('Recommendation: Choose A.')
    expect(item?.brief).toContain('Each option below')
    expect(item?.options).toEqual(['A', 'B'])
  })
})
