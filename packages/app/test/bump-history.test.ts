import type { TadeEvent } from '@tade/core'
import { expect, it } from 'vitest'
import { bumpHistory, bumpModels } from '../src/bump-history.ts'

const NOW = Date.parse('2026-12-20T10:00:00Z')
const DAY = 24 * 60 * 60_000
const event = (seq: number, daysAgo: number, over: Partial<TadeEvent> = {}): TadeEvent => ({
  seq,
  ts: new Date(NOW - daysAgo * DAY).toISOString(),
  type: 'task_bumped',
  task: `project/task-${seq}`,
  lane: null,
  run: null,
  urgency: 'notable',
  detail: { detector: 'same_check', from_model: 'a/small', model: 'a/medium' },
  ...over,
})

it('counts journaled detector fires over seven days, excluding manual steps and undo', () => {
  const history = bumpHistory(
    [
      event(1, 8),
      event(2, 7),
      event(3, 6, { detail: { detector: 'same_check', undo: true } }),
      event(4, 4, { type: 'task_bump_held', detail: { detector: 'jev_circles' } }),
      event(5, 1, { detail: { detector: 'manual', model: 'b/large' } }),
      event(6, 0),
    ],
    NOW,
  )
  expect(history.counts).toEqual({ same_check: 2, jev_circles: 1 })
  expect(history.recent.map((row) => [row.seq, bumpModels(row)])).toEqual([
    [6, 'a/small → a/medium'],
    [5, 'Unrecorded → b/large'],
    [2, 'a/small → a/medium'],
    [1, 'a/small → a/medium'],
  ])
})
