import { describe, expect, it } from 'vitest'
import { decisionBrief, openingSummary } from '../src/decision-brief.ts'
import type { TadeEvent } from '../src/events.ts'
import { documentsIn } from '../src/produces.ts'
import { askedIn, waitingItems } from '../src/waiting.ts'

const NOW = Date.parse('2026-12-20T12:00:00Z')
const SUMMARY = 'The cache is stale.\nChoose A to avoid downtime.\nDecide between A and B.'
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
const fold = (events: TadeEvent[]) =>
  waitingItems({ tasks: [], documents: documentsIn(events), asked: askedIn(events), now: NOW })

describe('a document decision brief', () => {
  it('keeps the whole opening summary, with or without a title and Windows line endings', () => {
    const text = `## Summary\n\n${SUMMARY}\n\n## Findings\nLater text.`
    expect(openingSummary(text)).toBe(SUMMARY)
    expect(openingSummary(`# Plan\n\n${text}`.replaceAll('\n', '\r\n'), false)).toBe(SUMMARY)
    expect(decisionBrief({ text })).toContain(`Executive summary\n${SUMMARY}\nAccept approves`)
  })

  it('rejects a late, short, overlong, fenced or truncated summary', () => {
    for (const bad of [
      `First paragraph.\n\n## Summary\n${SUMMARY}`,
      '## Summary\nOnly one line.',
      `## Summary\n${('word '.repeat(250) + '\n').repeat(3)}`,
      `## Summary\n${'Another line.\n'.repeat(7)}`,
      `## Summary\n\`\`\`\n${SUMMARY}\n\`\`\``,
    ])
      expect(openingSummary(bad)).toBeNull()
    expect(openingSummary(`## Summary\n${SUMMARY}`, false)).toBeNull()
  })

  it('labels the first paragraph as a fallback and does not invent a recommendation', () => {
    const brief = decisionBrief(
      { text: '# Plan\n\nThe cache is stale.\n\n## Recommendation\nRebuild nightly.' },
      ['Rebuild nightly', 'Fix in place'],
    )
    expect(brief).toContain('Executive summary missing — document excerpt: The cache is stale.')
    expect(brief).toContain('Each option below is recorded as your answer')
    expect(brief).not.toMatch(/Rebuild nightly|Accept approves|Reject records/)
    expect(decisionBrief({ summary: 'The agent finished the audit.' })).toContain(
      'Executive summary missing — agent’s completion note: The agent finished the audit.',
    )
  })

  it('has the summary on the first fold and uses the orchestrator’s own read for its question', () => {
    const ready = event(
      'document_ready',
      {
        produces: '/h/plan.md',
        asked: 'A or B?',
        documentSummary: SUMMARY,
      },
      1,
    )
    const asked = event(
      'question_asked',
      {
        id: 'q1',
        question: 'Which should be built?',
        options: ['A', 'B'],
        recommended: 0,
        about: 'doc:app/plan',
        to: 'person',
        executiveSummary: 'A avoids downtime; B is faster. Choose A.',
      },
      2,
    )
    expect(fold([ready])[0]?.brief).toContain(SUMMARY)
    expect(fold([ready, asked])[0]).toMatchObject({
      brief: expect.stringContaining('A avoids downtime; B is faster. Choose A.'),
      options: ['A', 'B'],
    })
    // A revised handoff must not display the summary of the old revision.
    const updated = event(
      'document_ready',
      { ...ready.detail, documentSummary: 'Now B is safe.' },
      3,
    )
    expect(fold([ready, asked, updated])[0]?.brief).toContain('Now B is safe.')
  })
})
