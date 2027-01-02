import { describe, expect, it } from 'vitest'
import { noticeOf } from '../src/assets/attention.js'
import type { Row } from '../src/assets/next/folds.js'
import { foldedRows, thereRows } from '../src/assets/next/inbox.js'
import { noticeKindOf } from '../src/assets/next/inbox-held.js'

// The status a browser notification reads from the rows themselves, including
// linked machines and rows an older Tade left without a folded Waiting.

const keyOf = (id: string) => `\u001f${id}`

function said(row: Row | undefined): string | undefined {
  if (row === undefined) throw new Error('no row')
  return noticeOf([{ key: row.key, title: row.name, kind: noticeKindOf(row) }])?.body
}

const row = (over: Partial<Row> & { id: string }): Row =>
  ({
    kind: 'task',
    key: keyOf(over.id),
    project: 'shop',
    name: over.id.slice(over.id.indexOf('/') + 1),
    group: 'need',
    task: null,
    queued: null,
    at: 0,
    what: '',
    ...over,
  }) as Row

const at = '2026-12-16T11:50:00.000Z'
const agent = (task: string, mark: string, over: object = {}) => ({
  task,
  title: null,
  mark,
  reason: mark === 'failed' ? 'its turn failed' : 'asks which branch',
  movedAt: at,
  rev: `r-${task}`,
  queued: false,
  parked: false,
  can: [],
  cannot: [],
  ...over,
})
const place = (agents: object[]) => ({
  id: 'ipax',
  name: 'ipax',
  projects: [{ name: 'shop', agents }],
})

describe('the status of a row without a folded Waiting', () => {
  it('classifies linked agents by real approval first, then the question they carry', () => {
    const lane = 'wants approval: a question in its lane: Which plan?'
    const rows = thereRows(
      [
        place([
          agent('shop/failed', 'failed', { title: 'Failed agent' }),
          agent('shop/approval', 'needs-you', {
            title: 'Approval agent',
            reason: lane,
            approval: { id: 'ap1', tool: 'Bash', command: 'npm i' },
            question: true,
          }),
          agent('shop/question', 'needs-you', {
            title: 'Question agent',
            question: true,
          }),
          agent('shop/lane-question', 'needs-you', {
            title: 'Lane question agent',
            reason: lane,
          }),
          agent('shop/grep', 'needs-you', {
            title: 'Grep agent',
            reason: 'wants approval: grep question notes.md',
          }),
        ]),
      ],
      keyOf,
      String,
    )
    expect(rows.map(said)).toEqual([
      '[Failed] Failed agent',
      '[Approve] Approval agent',
      '[Question] Question agent',
      '[Question] Lane question agent',
      '[Approve] Grep agent',
    ])
  })

  it('reads an outside ask as a request, and one that failed as failed', () => {
    const outside = row({
      id: 'ask:github:1',
      kind: 'ask',
      name: 'Add dark mode',
      asked: { item: 'github:1', state: 'proposed', because: 'waiting for approval' },
      what: 'Request: waiting for approval',
    })
    const folded = foldedRows([outside], { waiting: [], answered: [] }, keyOf)
    expect(folded[0]?.waiting).toBeUndefined()
    expect(said(folded[0])).toBe('[Request] Add dark mode')

    const failed = row({
      id: 'ask:github:2',
      kind: 'ask',
      name: 'Failed request',
      asked: { item: 'github:2', state: 'failure', because: 'gave up' },
      what: 'Request: gave up',
    })
    expect(said(foldedRows([failed], { waiting: [], answered: [] }, keyOf)[0])).toBe(
      '[Failed] Failed request',
    )
  })

  it('keeps a folded reminder’s status when its row key is encoded', () => {
    const waiting = {
      key: 'reminder:todo',
      kind: 'held',
      group: 'asks',
      project: 'shop',
      task: null,
      since: 0,
      says: { words: 'Drink water' },
      from: 'Tade',
    }
    const rows = foldedRows([], { waiting: [waiting], answered: [] }, keyOf)
    expect(rows[0]?.key).toBe(keyOf(waiting.key))
    expect(said(rows[0])).toBe('[Reminder] Drink water')
  })

  it('names older local rows by what they carry, and Unknown only when they carry nothing', () => {
    const question = row({
      id: 'shop/older',
      name: 'Older agent',
      task: {
        mark: 'needs-you',
        reason: 'a question for you',
        approval: null,
        checks: { state: 'unknown' },
      },
    })
    const document = row({
      id: 'doc:shop/older:plan.md',
      kind: 'doc',
      name: 'plan.md',
      doc: { task: 'shop/older', name: 'plan.md' },
    })
    const review = row({
      id: 'review:shop:7',
      kind: 'review',
      name: 'Review 7',
      group: 'review',
    })
    const red = row({
      id: 'shop/red',
      name: 'Red checks',
      group: 'work',
      task: {
        mark: 'working',
        reason: 'Agent running',
        approval: null,
        checks: { state: 'fail' },
      },
    })
    const rows = foldedRows([question, document, review, red], null, keyOf)
    expect(rows.map(said)).toEqual([
      '[Question] Older agent',
      '[Decide] plan.md',
      '[Proposal] Review 7',
      '[Failed] Red checks',
    ])

    const mystery = row({ id: 'mystery', kind: 'mystery', name: 'Mystery', what: null })
    expect(said(mystery)).toBe('[Unknown] Mystery')
  })
})
