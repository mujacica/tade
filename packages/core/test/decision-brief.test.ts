import { describe, expect, it } from 'vitest'
import {
  checkOpeningSummary,
  decisionBrief,
  isPage,
  openingSummary,
  pageTitle,
} from '../src/decision-brief.ts'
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

  it('names an HTML page by its title, else its first heading, without tags', () => {
    expect(pageTitle('<title>The plan &amp; more</title><h1>Other</h1>')).toBe('The plan & more')
    expect(
      pageTitle('<style>h1{}</style><svg><title>Icon</title></svg><h1>The <em>plan</em></h1>'),
    ).toBe('The plan')
    expect(pageTitle('<p>Nothing</p>')).toBeNull()
    expect([isPage('/h/a.html'), isPage('a.HTM'), isPage('a.md')]).toEqual([true, true, false])
  })

  it('never prints markup where a document has no summary', () => {
    const text = '# Plan\n\n<div class="x">**Choose** [the cache](https://x.test)</div>\n'
    const brief = decisionBrief({ text }) ?? ''
    expect(brief).toContain('Choose the cache')
    expect(brief).not.toMatch(/<div|class=|\*\*|https:/)
  })

  it('gives an HTML page its title and no summary, excerpt or word about one missing', () => {
    const path = '/h/plan.html'
    const events = [event('document_ready', { produces: path, asked: 'A or B?' }, 1)]
    const [item] = waitingItems({
      tasks: [],
      documents: documentsIn(events),
      asked: askedIn(events),
      documentText: new Map([[`doc:app/plan:${path}`, '<title>The plan</title><p>Words</p>']]),
      now: NOW,
    })
    expect(item).toMatchObject({ kind: 'document', pageTitle: 'The plan', says: 'A or B?' })
    expect(item?.brief ?? null).toBeNull()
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
