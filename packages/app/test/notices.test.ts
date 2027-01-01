import type { EventType, TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { aboutEvent, noticesSay, type Subject, settledWhy, standingOf } from '../src/notices.ts'

// Whether what Tade has to tell the orchestrator still holds when it is sent. Each line is shaped
// as the journal has it, from the notices that arrived half an hour late on 1 January 2027.

const SINCE = Date.parse('2027-01-01T18:20:00.000Z')
let seq = 0
const line = (
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
  ms = 60_000,
) =>
  ({
    seq: ++seq,
    ts: new Date(SINCE + ms).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as unknown as TadeEvent

const finding: Subject = { kind: 'finding', key: 'done-gate:r1' }
const judged = line('gate_judged', 'app/web', { gate: 'done-gate', run: 'r1' }, -1_000)
const parked: Subject = { kind: 'parked', task: 'app/fix' }
const item: Subject = { kind: 'leftover', from: 'app/web', item: 2 }
const question: Subject = { kind: 'question', id: '9f8ee204' }
const message: Subject = { kind: 'message', task: 'app/web', words: 'run `it`  again', at: SINCE }
const document: Subject = { kind: 'document', task: 'app/plan', path: '/plan.md' }
const task: Subject = { kind: 'task', task: 'app/web' }

describe('what settles a notice', () => {
  it.each<[string, Subject, TadeEvent[]]>([
    [
      'a verdict overruled',
      finding,
      [line('gate_settled', 'app/web', { gate: 'done-gate', run: 'r1', how: 'overruled' })],
    ],
    ['a verdict its task passed after', finding, [judged, line('gate_passed', 'app/web')]],
    ['a proposal decided', parked, [line('proposal_decided', 'app/fix', { decision: 'leave' })]],
    ['queued work started', parked, [line('queue_started', 'app/fix')]],
    ['a leftover left', item, [line('leftovers_decided', 'app/web', { leave: [1, 2] })]],
    [
      'a leftover folded',
      item,
      [line('leftovers_decided', 'app/web', { fold: [{ item: 2, into: 'app/fix' }] })],
    ],
    ['a question answered', question, [line('question_answered', 'app/web', { id: '9f8ee204' })]],
    [
      'a question passed on',
      question,
      [line('question_asked', 'app/web', { id: '9f8ee204', to: 'person', by: 'orchestrator' })],
    ],
    ['a message read', message, [line('message_delivered', 'app/web', { said: 'run it again' })]],
    ['a document answered', document, [line('document_triaged', 'app/plan', { path: '/plan.md' })]],
    ['a task finished', task, [line('task_done', 'app/web')]],
    ['a task removed', task, [line('task_removed', 'app/web')]],
  ])('%s', (_what, subject, events) => {
    expect(settledWhy(subject, SINCE, events)).toBeTruthy()
  })

  it.each<[string, Subject, TadeEvent[]]>([
    ['nothing found', finding, []],
    [
      'another run of the gate',
      finding,
      [line('gate_settled', 'app/web', { gate: 'done-gate', run: 'r2', how: 'overruled' })],
    ],
    ['another proposal', parked, [line('proposal_decided', 'app/other', { decision: 'leave' })]],
    ['what was decided before it was told', parked, [line('proposal_decided', 'app/fix', {}, -5)]],
    ['another item of the list', item, [line('leftovers_decided', 'app/web', { leave: [1] })]],
    [
      'the question as its agent asked it',
      question,
      [line('question_asked', 'app/web', { id: '9f8ee204', to: 'orchestrator', by: 'agent' })],
    ],
    ['other words read', message, [line('message_delivered', 'app/web', { said: 'stop' })]],
    ['a task at work', task, [line('run_started', 'app/web')]],
  ])('is not %s', (_what, subject, events) => {
    expect(settledWhy(subject, SINCE, events)).toBeNull()
  })

  it('drops a notice only once all it is about is settled, and says what of it is', () => {
    const about = [parked, item]
    const one = line('proposal_decided', 'app/fix', { decision: 'leave' })
    const some = standingOf({ at: SINCE, about }, [one])
    expect(some.gone).toBe(false)
    expect(some.settled).toEqual(['app/fix was decided: leave'])
    const all = [one, line('leftovers_decided', 'app/web', { leave: [2] })]
    expect(standingOf({ at: SINCE, about }, all).gone).toBe(true)
    // About nothing the journal can settle, or the person's own: always told.
    expect(standingOf({ at: SINCE }, all).gone).toBe(false)
    expect(standingOf({ at: SINCE, about, theirs: true }, all).gone).toBe(false)
  })

  it('reads what a journal line is about, and when it happened', () => {
    expect(
      aboutEvent(line('question_asked', 'app/web', { id: '9f8ee204', to: 'orchestrator' }, 0)),
    ).toEqual({ at: SINCE, about: [question] })
    expect(aboutEvent(line('document_answered', 'app/plan', { path: '/plan.md' }, 0))).toEqual({
      at: SINCE,
      theirs: true,
    })
  })
})

describe('the one message it goes as', () => {
  it('is newest first, with when it happened on what is more than a few minutes old', () => {
    const now = SINCE + 20 * 60_000
    const said = noticesSay(
      [
        { at: SINCE, text: 'the old one' },
        { at: now - 30_000, text: 'the new one', settled: ['app/fix finished'] },
      ],
      now,
      () => '18:20',
    )
    expect(said).toContain('2 things to tell you, newest first:')
    expect(said.indexOf('the new one')).toBeLessThan(said.indexOf('the old one'))
    expect(said).toContain('(18:20, 20 min ago) the old one')
    expect(said).not.toContain('ago) the new one')
    expect(said).toContain('leave these out: app/fix finished.')
  })
})
