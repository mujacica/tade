import { matchesFilter, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PAGE, readHistories as readAll } from '../src/histories.ts'
import type { ScheduleFold } from '../src/schedule-fold.ts'
import { KEPT } from '../src/schedule-fold.ts'

// The whole-history lists the window reads once it is up. What they are held
// to: every list is cut at the moment the tail was read, so a line appended
// while they are read is the subscription's to count and never theirs as well;
// and a list that cannot be read is an empty one and a sentence, never a
// window that does not open or one that says nothing.

const event = (seq: number, type: string, task: string | null = 'app/refunds'): TadeEvent =>
  ({
    seq,
    ts: '2026-10-11T09:00:00.000Z',
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail: type === 'usage' ? { tokens: 1, usd: 0 } : {},
  }) as TadeEvent

type Filter = { limit?: number; types?: readonly string[] }

/** When the window opened, which the usage fold splits on: before every line here. */
const OPENED = Date.parse('2026-10-01T00:00:00.000Z')
const readHistories = (client: never) => readAll(client, OPENED)

/**
 * A journal that answers like the workbench does, over `lines`, failing the
 * reads `fail` picks — and `then` run after each read, which is how a line is
 * appended between two of them.
 */
function journal(
  lines: TadeEvent[],
  fail: (filter: Filter) => boolean = () => false,
  then: (filter: Filter) => void = () => {},
) {
  return {
    events: async (filter: Filter = {}) => {
      if (fail(filter)) throw new Error('database disk image is malformed')
      const matched = lines.filter((one) => matchesFilter(one, filter as never))
      then(filter)
      return filter.limit ? matched.slice(-filter.limit) : matched
    },
    // Like `EventLog.pages`: oldest first, `size` at a time, the next page
    // matched at the moment it is asked for.
    eventPages: async function* (filter: Filter = {}, size = PAGE) {
      let since = 0
      for (;;) {
        if (fail(filter)) throw new Error('database disk image is malformed')
        const page = lines
          .filter((one) => one.seq > since && matchesFilter(one, filter as never))
          .slice(0, size)
        then(filter)
        if (page.length === 0) return
        yield page
        since = page.at(-1)?.seq ?? since
      }
    },
  }
}

/** A watch's quiet look, as a watch writes one every few minutes, marked with its `seq` as `left`. */
const look = (seq: number, detail: Record<string, unknown> = {}): TadeEvent => ({
  ...event(seq, 'watch_checked', null),
  detail: { schedule: 'review-branch-checks', found: 0, left: seq, ...detail },
})

const looksOf = (read: { schedules: ScheduleFold }) =>
  read.schedules.watchedOf('review-branch-checks').looks.map((one) => one.left)

describe('reading the journal once the window is up', () => {
  it('cuts every list at the tail, so a line appended meanwhile is not counted here', async () => {
    const lines = [event(1, 'usage'), event(2, 'run_started'), event(3, 'task_done')]
    // Appended the moment the tail has been read, so every list after it sees them.
    const client = journal(lines, undefined, (filter) => {
      if (filter.limit !== undefined) lines.push(event(4, 'usage'), event(5, 'task_done'))
    })
    const read = await readHistories(client as never)
    expect(read.upTo).toBe(3)
    expect(read.recent.map((one) => one.seq)).toEqual([1, 2, 3])
    expect(read.usage.events.map((one) => one.seq)).toEqual([1])
    expect(read.told.map((one) => one.seq)).toEqual([2, 3])
    expect(read.failed).toEqual([])
  })

  it('takes the inbox’s lines out of the queue’s and finishing’s, each once and in order', async () => {
    const lines = [
      event(1, 'intake_received'),
      event(2, 'run_started'),
      event(3, 'usage'),
      event(4, 'task_done'),
      event(5, 'turn_done'),
      event(6, 'watch_found'),
      event(7, 'queue_changed'),
    ]
    const read = await readHistories(journal(lines) as never)
    // `run_started` is in both lists, and is still one line here.
    expect(read.inbox.map((one) => [one.seq, one.type])).toEqual([
      [1, 'intake_received'],
      [2, 'run_started'],
      [4, 'task_done'],
      [6, 'watch_found'],
      [7, 'queue_changed'],
    ])
  })

  it('keeps the tool calls that overruled the checks, and no other tool call', async () => {
    const call = (seq: number, tool: string): TadeEvent => ({
      ...event(seq, 'tool_call'),
      detail: { tool },
    })
    const lines = [call(1, 'status'), call(2, 'checks_override'), call(3, 'checks_run')]
    const read = await readHistories(journal(lines) as never)
    expect(read.overrides.map((one) => one.seq)).toEqual([2])
  })

  it('reads a list it cannot read as nothing, and says which', async () => {
    const client = journal(
      [event(1, 'usage'), event(2, 'task_done')],
      (filter) => filter.types?.includes('usage') === true,
    )
    const read = await readHistories(client as never)
    expect(read.usage.events).toEqual([])
    expect(read.told.map((one) => one.seq)).toEqual([2])
    expect(read.failed).toHaveLength(1)
    expect(read.failed[0]).toContain('what was spent')
    expect(read.failed[0]).toContain('database disk image is malformed')
  })

  it('cuts nothing when the tail itself cannot be read, and stands the newest line in for it', async () => {
    const client = journal(
      [event(1, 'usage'), event(5, 'task_done')],
      (filter) => filter.limit !== undefined,
    )
    const read = await readHistories(client as never)
    expect(read.recent).toEqual([])
    expect(read.usage.events.map((one) => one.seq)).toEqual([1])
    expect(read.upTo).toBe(5)
    expect(read.failed[0]).toContain('what happened lately')
  })

  it('folds what every schedule did as it reads it, a page at a time, and keeps none of it as a list', async () => {
    // The first look says where the next starts; every one after says it stayed there.
    const looks = Array.from({ length: PAGE * 3 + 7 }, (_, i) =>
      look(i + 2, i === 0 ? { since: 'abc123' } : { sinceSame: true }),
    )
    const lines = [event(1, 'queue_held'), ...looks, event(looks.length + 2, 'queue_changed')]
    let pages = 0
    const client = journal(lines, undefined, (filter) => {
      if (filter.types?.includes('watch_checked')) pages++
    })
    const read = await readHistories(client as never)
    // Nothing a schedule wrote is in the queue's list: it went into the fold.
    expect(read.queue.map((one) => one.type)).toEqual(['queue_held', 'queue_changed'])
    expect(pages).toBeGreaterThanOrEqual(4)
    // The fold's newest looks, newest first, and the cursor from a page long gone.
    const newest = looks.length + 1
    expect(looksOf(read)).toEqual(Array.from({ length: KEPT }, (_, i) => newest - i))
    expect(read.schedules.watchedOf('review-branch-checks').since).toBe('abc123')
    expect(read.failed).toEqual([])
  })

  it('folds no schedule line written after the tail, which the subscription counts', async () => {
    const lines = [look(1), event(2, 'queue_held')]
    const client = journal(lines, undefined, (filter) => {
      if (filter.limit !== undefined) lines.push(look(3))
    })
    const read = await readHistories(client as never)
    expect(read.upTo).toBe(2)
    expect(looksOf(read)).toEqual([1])
  })

  it('hands a finding to the inbox out of the fold, in the journal’s order', async () => {
    const found: TadeEvent = {
      ...event(3, 'watch_found', null),
      detail: { schedule: 'review-branch-checks', key: 'a1' },
    }
    const lines = [event(1, 'intake_received'), look(2), found, event(4, 'queue_changed')]
    const read = await readHistories(journal(lines) as never)
    expect(read.inbox.map((one) => [one.seq, one.type])).toEqual([
      [1, 'intake_received'],
      [3, 'watch_found'],
      [4, 'queue_changed'],
    ])
    const watched = read.schedules.watchedOf('review-branch-checks')
    expect(watched.findings.map((one) => one.key)).toEqual(['a1'])
  })

  it('reads schedules it cannot read as none, and says so, rather than half a fold', async () => {
    const lines = [look(1), event(2, 'queue_held'), look(3)]
    const read = await readHistories(
      journal(lines, (filter) => filter.types?.includes('watch_checked') === true) as never,
    )
    expect(looksOf(read)).toEqual([])
    expect(read.queue.map((one) => one.seq)).toEqual([2])
    expect(read.failed).toHaveLength(1)
    expect(read.failed[0]).toContain('what the schedules did')
  })

  it('folds what was spent as it reads it, a page at a time, and adds up every page', async () => {
    // A line a minute, so the fold merges each quarter hour's into one.
    const spend = Array.from({ length: PAGE * 2 + 3 }, (_, i) => ({
      ...event(i + 1, 'usage'),
      ts: new Date(Date.parse('2026-10-11T09:00:00.000Z') + i * 60_000).toISOString(),
    }))
    let pages = 0
    const client = journal(spend, undefined, (filter) => {
      if (filter.types?.includes('usage') && filter.limit === undefined) pages++
    })
    const read = await readHistories(client as never)
    expect(pages).toBeGreaterThanOrEqual(3)
    expect(read.usage.size).toBe(spend.length)
    const tokens = read.usage.events.reduce((sum, one) => sum + Number(one.detail.tokens), 0)
    expect(tokens).toBe(spend.length)
    expect(read.usage.events.length).toBeLessThan(spend.length)
    expect(read.upTo).toBe(spend.length)
  })

  it('reads what was spent as nothing when a page fails part way, rather than half of it', async () => {
    const spend = Array.from({ length: PAGE + 3 }, (_, i) => event(i + 1, 'usage'))
    let asked = 0
    const client = journal(spend, (filter) => {
      if (!filter.types?.includes('usage') || filter.limit !== undefined) return false
      return ++asked > 1
    })
    const read = await readHistories(client as never)
    expect(asked).toBeGreaterThan(1)
    expect(read.usage.size).toBe(0)
    expect(read.usage.events).toEqual([])
    expect(read.failed).toHaveLength(1)
    expect(read.failed[0]).toContain('what was spent')
  })
})
