import { describe, expect, it } from 'vitest'
import { checkOpeningSummary, decisionBrief, openingSummary } from '../src/decision-brief.ts'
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

  it('says its title where it opens with one, and none where it does not', () => {
    const text = `## Summary\n\n${SUMMARY}\n\n## Findings\nLater text.`
    expect(checkOpeningSummary(text)).toEqual({ ok: true, summary: SUMMARY, title: null })
    expect(checkOpeningSummary(`#   Refunds plan  \r\n\r\n${text}`)).toEqual({
      ok: true,
      summary: SUMMARY,
      title: 'Refunds plan',
    })
  })

  it('reads an HTML title and Summary without its tags, styling or icon sprite', () => {
    const text = `<!doctype html>
<html><head><title>Metadata title</title><style>p{color:red}</style></head>
<body><svg><symbol id="icon"><path d="M0 0"/></symbol></svg><header>
<h1>The <em>plan</em></h1><h2 id="summary">Summary</h2>
<ul><li>The cache is stale &amp; hidden.</li>
<li>Choose <b>B</b> &#8212; it avoids downtime.</li>
<li>Decide A or B.</li></ul>
</header><section><h2>Findings</h2><p>Later text.</p></section></body></html>`
    expect(checkOpeningSummary(text, true, 'html')).toEqual({
      ok: true,
      summary: '- The cache is stale & hidden.\n- Choose B — it avoids downtime.\n- Decide A or B.',
      title: 'The plan',
    })
  })

  it('stops at a horizontal rule instead of pulling later decisions into the summary', () => {
    const text = `## Summary\n${SUMMARY}\n\n---\n\n**Decision:** B.\n- Later detail.\n\n## Findings\nMore detail.`
    expect(openingSummary(text)).toBe(SUMMARY)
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

  it('says exactly which rules failed and by how much', () => {
    expect(checkOpeningSummary('## Summary\nOnly one line.')).toEqual({
      ok: false,
      problems: [
        'the opening ## Summary has 1 non-empty line; it needs at least 3, so add 2 more lines',
      ],
    })
    expect(checkOpeningSummary(`## Summary\n${'Another line.\n'.repeat(7)}`)).toEqual({
      ok: false,
      problems: [
        'the opening ## Summary has 7 non-empty lines; it allows at most 6, so move 1 line below a following heading or ---',
      ],
    })
    const overlong = ['x'.repeat(401), 'y'.repeat(401), 'z'.repeat(401)].join('\n')
    expect(checkOpeningSummary(`## Summary\n${overlong}`)).toEqual({
      ok: false,
      problems: [
        'the opening ## Summary is 1205 characters; the limit is 1200, so shorten it by 5 characters',
      ],
    })
    expect(checkOpeningSummary('## Summary\n<!-- note -->\nFirst.\nSecond.')).toEqual({
      ok: false,
      problems: [
        'line 1 of the opening ## Summary starts a fenced code block or HTML comment; use plain text or bullet lines instead',
      ],
    })
    expect(checkOpeningSummary(`First paragraph.\n\n## Summary\n${SUMMARY}`)).toEqual({
      ok: false,
      problems: [
        'the document does not open with ## Summary directly after an optional # title; add that heading before any other content',
      ],
    })
    expect(checkOpeningSummary(`## Summary\n${SUMMARY}`, false)).toEqual({
      ok: false,
      problems: [
        'the opening ## Summary has no following heading or horizontal rule (---) in the bytes read, so Tade cannot tell where it ends; add one after the summary',
      ],
    })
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
