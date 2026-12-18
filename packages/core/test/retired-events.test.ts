import { describe, expect, it } from 'vitest'
import { taskCostsFrom } from '../src/estimate.ts'
import { evaluationsFrom } from '../src/evaluations.ts'
import { RETIRED_TYPES } from '../src/event-names.ts'
import { DEFAULT_URGENCY, EventType, matchesFilter, type TadeEvent } from '../src/events.ts'
import { spendFrom } from '../src/spend.ts'
import { statsFrom } from '../src/stats.ts'

// Races and replays were removed on 16 Dec 2026, and a journal from before
// still holds their lines: events.jsonl is append-only. They are skipped, never
// thrown over, and what they left in other lines keeps meaning what it meant.

let seq = 0
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString()
const line = (
  type: string,
  task: string | null,
  minute: number,
  detail: Record<string, unknown> = {},
): TadeEvent =>
  ({
    seq: ++seq,
    ts: at(minute),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

/** A journal from before the removal: a race decided, and a replay with one entrant. */
const before: TadeEvent[] = [
  line('task_created', 'app/fix', 0, { workspace: 'worktree' }),
  line('task_done', 'app/fix', 10, { by: 'rule', rule: 'merged' }),
  line('task_created', 'app/dark-1', 1, { race: 'dark', workspace: 'worktree' }),
  line('race_won', null, 20, { race: 'dark', project: 'app', task: 'app/dark-1', by: 'you' }),
  line('replay_started', null, 30, { replay: 'night', project: 'app', cases: [] }),
  line('task_created', 'app/night-1', 31, { replay: 'night', workspace: 'worktree' }),
  line('replay_graded', 'app/night-1', 40, { state: 'failed', failed: ['tests'] }),
  line('task_done', 'app/night-1', 41, { by: 'rule', rule: 'committed' }),
  line('replay_stopped', null, 42, { replay: 'night', stopped: [] }),
]

describe('a journal from before races and replays were removed', () => {
  it('names types Tade no longer writes', () => {
    for (const type of RETIRED_TYPES) {
      expect(EventType.safeParse(type).success, type).toBe(false)
      expect(type in DEFAULT_URGENCY, type).toBe(false)
    }
  })

  it('is folded without throwing, and a replay entrant is never counted as work', () => {
    const evals = evaluationsFrom(before, { since: 0, spent: {}, findings: null })
    // The fix and the race's entrant were asked for; the replay's entrant was a measurement.
    expect(evals.total.tasks).toBe(2)
    expect(taskCostsFrom(before).map((one) => one.task)).toEqual(['app/fix'])
    expect(() => spendFrom(before)).not.toThrow()
    expect(() => statsFrom(before)).not.toThrow()
  })

  it('never answers a filter that asks for what Tade writes now', () => {
    const now = EventType.options
    for (const old of before.filter((one) =>
      (RETIRED_TYPES as readonly string[]).includes(one.type),
    ))
      expect(matchesFilter(old, { types: now })).toBe(false)
  })
})
