import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  LIMITED_STALE_MS,
  LIMITED_WAITS,
  type Limited,
  limitedDue,
  limitedStep,
} from '../src/rate-limited.ts'

// Agents a rate limit cut off, folded out of the journal's own lines: which are
// due to be told to carry on, and when.

const T = Date.UTC(2026, 11, 30, 16, 0, 0)
const MINUTE = 60_000
/** As Claude Code's answer was recorded on 30 December. */
const WHY =
  "model_error: Incomplete Claude Code upstream response (status 429, capture incomplete, upstream said: This request would exceed your account's rate limit. Please try again later.)"

const line = (type: string, at: number, detail = {}, task = 'tade/fix'): TadeEvent => ({
  seq: at,
  ts: new Date(at).toISOString(),
  type: type as TadeEvent['type'],
  urgency: 'notable',
  task,
  lane: null,
  run: `${task}/agent`,
  detail,
})
const cut = (at: number, task?: string) =>
  line('turn_done', at, { status: 'error', why: WHY }, task)
const fold = (...lines: TadeEvent[]) => {
  const limited = new Map<string, Limited>()
  for (const one of lines) limitedStep(limited, one)
  return limited
}

describe('an agent cut off by a rate limit', () => {
  it('is due a few minutes on, and not before', () => {
    const limited = fold(cut(T))
    expect(limitedDue(limited, T + 5 * MINUTE - 1)).toEqual([])
    expect(limitedDue(limited, T + 5 * MINUTE)).toEqual(['tade/fix'])
  })

  it('waits longer each time the limit is still there, and is left alone in the end', () => {
    const lines: TadeEvent[] = []
    let at = T
    for (const wait of LIMITED_WAITS) {
      lines.push(line('turn_started', at), cut(at + 1))
      expect(limitedDue(fold(...lines), at + wait)).toEqual([])
      expect(limitedDue(fold(...lines), at + 1 + wait)).toEqual(['tade/fix'])
      at += wait + MINUTE
    }
    lines.push(line('turn_started', at), cut(at + 1))
    expect(limitedDue(fold(...lines), at + LIMITED_STALE_MS - 1)).toEqual([])
  })

  it('is not told once anything took it up, and a good turn starts the count again', () => {
    const later = T + 60 * MINUTE
    expect(limitedDue(fold(cut(T), line('turn_started', T + 1)), later)).toEqual([])
    const again = fold(
      cut(T),
      line('turn_started', T + 1),
      line('turn_done', T + 2, { status: 'ok' }),
      cut(T + 3),
    )
    expect(again.get('tade/fix')?.times).toBe(1)
    for (const end of ['task_done', 'task_removed', 'agent_closed']) {
      expect(limitedDue(fold(cut(T), line(end, T + 1)), later)).toEqual([])
    }
  })

  it('is only one whose provider said so, with nobody in the conversation', () => {
    const later = T + 60 * MINUTE
    const other = (detail: object) => limitedDue(fold(line('turn_done', T, detail)), later)
    expect(other({ status: 'error', why: 'Not sent. tade is linked to personal' })).toEqual([])
    expect(other({ status: 'aborted', why: WHY })).toEqual([])
    expect(other({ status: 'error' })).toEqual([])
    expect(limitedDue(fold(cut(T, 'chats/3')), later)).toEqual([])
  })

  it('goes longest waiting first, and is history after a while', () => {
    const limited = fold(cut(T + 1, 'tade/b'), cut(T, 'tade/a'))
    expect(limitedDue(limited, T + 10 * MINUTE)).toEqual(['tade/a', 'tade/b'])
    expect(limitedDue(limited, T + 1 + LIMITED_STALE_MS)).toEqual([])
  })
})
