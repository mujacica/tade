import type { Waiting } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import {
  ANSWERED_PAGE,
  AnsweredPageSchema,
  answeredBefore,
  INBOX_MOST,
  type InboxIn,
  inboxOut,
} from '../src/inbox-out.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW, reach } from './fixtures.ts'

// What waits on the person crosses to the page as one field, whole: the fold
// the window folded (`waitingItems`) with every word a `Said` in the budget,
// so the page's Inbox and this machine's tile are grouped by the same list
// DECISIONS draws.

const waiting = (over: Partial<Waiting & { doc: string | null }> = {}) => ({
  key: 'asked:q1',
  rev: 'person:q1',
  kind: 'asked' as const,
  group: 'asks' as const,
  owner: 'person' as const,
  project: 'sentry',
  task: 'sentry/server-ui',
  since: NOW - 60_000,
  says: 'Which direction should the Server desk take?',
  options: ['A', 'B'],
  recommended: 0,
  asked: 'q1',
  seen: false,
  doc: null,
  ...over,
})

const inbox = (over: Partial<InboxIn> = {}): InboxIn => ({
  waiting: [waiting()],
  answered: [
    {
      key: 'proposal:sentry/x',
      kind: 'proposal',
      task: 'sentry/x',
      says: 'x',
      answer: 'leave: done already',
      by: 'orchestrator',
      device: null,
      at: NOW - 3_600_000,
      mine: false,
      said: null,
    },
  ],
  ...over,
})

describe('what waits, on the snapshot', () => {
  it('carries the fold as the page reads it, and the schema holds it', () => {
    const snapshot = snapshotOf(input({ reach: reach(), inbox: inbox() }), NOW)
    expect(SnapshotSchema.parse(snapshot).inbox?.waiting[0]).toMatchObject({
      key: 'asked:q1',
      group: 'asks',
      says: { words: 'Which direction should the Server desk take?', more: false },
      options: ['A', 'B'],
    })
    expect(snapshot.inbox?.answered[0]).toMatchObject({ by: 'orchestrator', mine: false })
  })

  it('carries a document brief as cleaned, budgeted text', () => {
    const out = inboxOut(
      inbox({
        waiting: [
          waiting({
            kind: 'document',
            key: 'doc:sentry/plan:/h/plan.md',
            brief: 'Recommendation: Choose B.\nAccept approves it.',
          }),
        ],
      }),
      { text: 100 },
    )
    expect(out.waiting[0]?.brief).toEqual({
      words: 'Recommendation: Choose B.\nAccept approves it.',
      more: false,
    })
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        inbox: inbox({
          waiting: [waiting({ kind: 'document', brief: 'Recommendation: Choose B.' })],
        }),
      }),
      NOW,
    )
    expect(SnapshotSchema.parse(snapshot).inbox?.waiting[0]?.brief).toMatchObject({
      words: 'Recommendation: Choose B.',
    })
  })

  it('carries what an HTML page calls itself, and nothing where there is none', () => {
    const out = inboxOut(
      inbox({ waiting: [waiting({ kind: 'document', pageTitle: 'The mock' }), waiting()] }),
      { text: 100 },
    )
    expect(out.waiting[0]?.pageTitle).toEqual({ words: 'The mock', more: false })
    expect(out.waiting[1]).not.toHaveProperty('pageTitle')
  })

  it('carries the person’s answers before Tade’s own, and counts what did not fit', () => {
    const one = inbox().answered[0]!
    const tade = Array.from({ length: INBOX_MOST.answered + 3 }, (_, at) => ({
      ...one,
      key: `proposal:x/${at}`,
    }))
    const mine = { ...one, key: 'asked:mine', mine: true, by: 'person' as const }
    const out = inboxOut(inbox({ answered: [...tade, mine] }), { text: 100 })
    expect(out.answered).toHaveLength(INBOX_MOST.answered)
    expect(out.answered.some((row) => row.key === 'asked:mine')).toBe(true)
    expect(out.left).toEqual({ mine: 0, tade: 4 })
  })

  it('reads every answer the snapshot did not carry, a page at a time, and nothing twice', () => {
    const one = inbox().answered[0]!
    const tade = Array.from({ length: INBOX_MOST.answered + ANSWERED_PAGE + 5 }, (_, at) => ({
      ...one,
      key: `proposal:x/${at}`,
    }))
    const held = inbox({ answered: tade })
    const sent = new Set(inboxOut(held, { text: 100 }).answered.map((row) => row.key))
    const read: string[] = []
    let after = ''
    for (let page = 0; page < 5; page++) {
      const got = AnsweredPageSchema.parse(answeredBefore(held, false, after, { text: 100 }))
      read.push(...got.rows.map((row) => row.key))
      if (!got.more) break
      after = got.rows.at(-1)?.key ?? ''
    }
    // Every one left out is read, in order, and none the snapshot already had.
    expect(read).toEqual(tade.map((row) => row.key).filter((key) => !sent.has(key)))
    expect(read).toHaveLength(ANSWERED_PAGE + 5)
    // The person's own were all carried: nothing more of theirs.
    expect(answeredBefore(held, true, '', { text: 100 })).toEqual({ rows: [], more: false })
    // A key it does not hold is answered as nothing, never as the beginning again.
    expect(answeredBefore(held, false, 'proposal:nope', { text: 100 }).rows).toEqual([])
  })

  it('carries none where the window hands none, as an older Tade’s', () => {
    expect(snapshotOf(input({ reach: reach() }), NOW).inbox).toBeUndefined()
  })

  it('cuts every word to the text budget, and the list to its most', () => {
    const long = 'x'.repeat(5_000)
    const many = Array.from({ length: INBOX_MOST.waiting + 7 }, (_, i) =>
      waiting({ key: `asked:${i}`, says: long }),
    )
    const out = inboxOut(inbox({ waiting: many }), { text: 100 })
    expect(out.waiting).toHaveLength(INBOX_MOST.waiting)
    expect(out.waiting[0]?.says).toEqual({ words: 'x'.repeat(100), more: true })
  })

  it('sends it whole in a delta when it moved, and nothing when it did not', () => {
    const was = snapshotOf(input({ reach: reach(), inbox: inbox() }), NOW)
    expect(deltaBetween(was, snapshotOf(input({ reach: reach(), inbox: inbox() }), NOW))).toBeNull()
    const answered = inbox({ waiting: [] })
    const is = snapshotOf(input({ reach: reach(), inbox: answered }), NOW)
    const delta = deltaBetween(was, is)
    expect(DeltaSchema.parse(delta).inbox?.waiting).toEqual([])
    expect(applyDelta(was, delta!).inbox?.waiting).toEqual([])
  })
})
