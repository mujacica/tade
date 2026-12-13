import { describe, expect, it } from 'vitest'
import { cacheFrom, cacheMissOf, cacheSays } from '../src/cache.ts'
import type { TadeEvent } from '../src/events.ts'

let seq = 0
function usage(
  task: string,
  at: string,
  d: { model?: string; prefix?: string; input: number; cacheRead?: number; cacheWrite?: number },
): TadeEvent {
  return {
    seq: ++seq,
    ts: `2026-12-13T${at}.000Z`,
    type: 'usage',
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail: {
      model: d.model ?? 'claude-sonnet-5-5',
      input: d.input,
      cacheRead: d.cacheRead ?? 0,
      cacheWrite: d.cacheWrite ?? 0,
      ...(d.prefix ? { prefix: d.prefix } : {}),
    },
  } as TadeEvent
}

describe('how a task’s cache held', () => {
  it('counts the share read from the cache, prefix changes on one model, and misses behind the same prefix', () => {
    const events = [
      usage('t/a', '10:00:00', { prefix: 'p1', input: 100, cacheWrite: 5000 }),
      usage('t/a', '10:00:30', { prefix: 'p1', input: 100, cacheRead: 5000 }),
      // A background call on another model, with a prefix of its own: no change.
      usage('t/a', '10:00:40', { model: 'claude-haiku-5-5', prefix: 'h1', input: 3000 }),
      // The same model's instructions rewritten mid-task: a change, and no miss.
      usage('t/a', '10:01:00', { prefix: 'p2', input: 5100 }),
      // The same prefix a minute later reading nothing: a miss.
      usage('t/a', '10:02:00', { prefix: 'p2', input: 5200 }),
      // The same prefix ten minutes on reading nothing: the cache's life is past.
      usage('t/a', '10:12:00', { prefix: 'p2', input: 5300 }),
      usage('t/b', '10:00:00', { input: 10 }),
    ]
    const [a, b] = cacheFrom(events)
    expect(a).toMatchObject({
      task: 't/a',
      calls: 6,
      seen: 6,
      changed: 1,
      misses: 1,
      prefixes: { 'claude-sonnet-5-5': 2, 'claude-haiku-5-5': 1 },
      cacheRead: 5000,
      cacheWrite: 5000,
    })
    expect(a?.readShare).toBeCloseTo(5000 / (100 + 5000 + 100 + 5000 + 3000 + 5100 + 5200 + 5300))
    expect(b).toMatchObject({ task: 't/b', calls: 1, seen: 0, changed: 0, misses: 0 })
    expect(cacheSays(a as NonNullable<typeof a>)).toBe(
      't/a: 6 calls, 17% read from cache · prefix changed 1× · 1 miss behind the same prefix',
    )
    expect(cacheSays(b as NonNullable<typeof b>)).toBe(
      't/b: 1 call, 0% read from cache · 1 with no prefix recorded',
    )
  })

  it('never calls a miss one too small to cache, one that read the cache, or one with no prefix', () => {
    const call = {
      task: 't',
      model: 'm',
      prefix: 'p',
      at: 60_000,
      input: 5000,
      cacheRead: 0,
      cacheWrite: 0,
    }
    const earlier = [{ ...call, at: 0 }]
    expect(cacheMissOf(earlier, call)).toBe(earlier[0])
    expect(cacheMissOf(earlier, { ...call, input: 500 })).toBeNull()
    expect(cacheMissOf(earlier, { ...call, cacheRead: 10 })).toBeNull()
    expect(cacheMissOf(earlier, { ...call, prefix: null })).toBeNull()
    expect(cacheMissOf(earlier, { ...call, task: 'other' })).toBeNull()
  })

  it('has no share to say for a task that sent no prompt', () => {
    const [r] = cacheFrom([usage('t/c', '10:00:00', { input: 0 })])
    expect(r?.readShare).toBeNull()
    expect(cacheSays(r as NonNullable<typeof r>)).toContain('—')
  })
})
