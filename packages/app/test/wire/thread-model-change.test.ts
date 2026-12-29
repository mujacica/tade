import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { ThreadArchive } from '../../src/wire/thread-archive.ts'
import { ThreadModelChange } from '../../src/wire/thread-model-change.ts'

// A thread's model told (design §5.1): its agent starts again on it between turns — at once where
// it is idle, after `turn_done` where it is in one, never cut off mid-turn — and a stopped one is
// left to start on it when next told something. And the archive sweep: on its beat, hourly, never
// before the threads are read, writing Tade's told line for each thread the core's rule names.

type Standing = 'running' | 'idle' | 'stopped' | 'none'

function harness(standing: Standing) {
  const told: Record<string, unknown>[] = []
  const restarted: string[] = []
  const listeners = new Set<(event: TadeEvent) => void>()
  const warned: string[] = []
  const change = new ThreadModelChange({
    tell: async (detail) => {
      told.push(detail)
    },
    standing: async () => standing,
    restart: async (thread) => {
      restarted.push(thread)
    },
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    agentOf: (thread) => (thread.startsWith('topic:') ? `here/${thread.slice(6)}` : null),
    warn: (message) => warned.push(message),
  })
  const turnDone = (task: string) => {
    for (const fn of [...listeners])
      fn({ seq: 1, ts: '', type: 'turn_done', task, detail: {} } as unknown as TadeEvent)
  }
  return { change, told, restarted, listeners, warned, turnDone }
}

const SMALL = { model: 'small', account: '', thinking: '' }

describe('a thread’s model, changed', () => {
  it('starts an idle agent again on it at once', async () => {
    const one = harness('idle')
    const got = await one.change.change('topic:fan', SMALL, 'device d1')
    expect(one.told).toEqual([{ thread: 'topic:fan', ...SMALL }])
    expect(one.restarted).toEqual(['topic:fan'])
    expect(got.pending).toBe(false)
  })

  it('waits for a running turn to end, says pending meanwhile, then starts it again once', async () => {
    const one = harness('running')
    const got = await one.change.change('topic:fan', SMALL, 'you')
    expect(got).toEqual({ said: 'switches after this turn', pending: true })
    expect(one.restarted).toEqual([])
    expect(one.change.pending('topic:fan')).toBe(true)
    // Another agent's turn ending is not this one's.
    one.turnDone('here/other')
    expect(one.restarted).toEqual([])
    one.turnDone('here/fan')
    await Promise.resolve()
    expect(one.restarted).toEqual(['topic:fan'])
    expect(one.change.pending('topic:fan')).toBe(false)
    // Nothing is listened to once nothing waits.
    expect(one.listeners.size).toBe(0)
    one.turnDone('here/fan')
    expect(one.restarted).toEqual(['topic:fan'])
  })

  it('leaves a stopped agent to start on it when next told something', async () => {
    const one = harness('stopped')
    const got = await one.change.change('topic:fan', SMALL, 'you')
    expect(one.restarted).toEqual([])
    expect(got.pending).toBe(false)
  })
})

describe('the archive sweep', () => {
  const thread = (key: string, last: number, more: Record<string, unknown> = {}) => ({
    key,
    home: 'channel:general',
    last,
    pinned: false,
    archived: false,
    waiting: 0,
    ...more,
  })

  it('archives what went quiet as Tade’s told line, on open and then hourly, never before a read', async () => {
    const DAY = 24 * 3_600_000
    let now = 100 * DAY
    let shown: unknown = null
    const told: { type: string; detail: Record<string, unknown>; by: string }[] = []
    const sweep = new ThreadArchive({
      threads: {
        shown: () => shown as never,
        told: async (type, detail, by) => {
          told.push({ type, detail, by })
        },
      },
      config: () => ({ threads: { archive_after_days: 14 }, channels: {} }) as never,
      now: () => now,
      trouble: () => {},
    })
    sweep.beat()
    expect(told).toEqual([])
    shown = {
      area: { pinned: [] },
      fold: {
        threads: [
          thread('topic:old', now - 15 * DAY),
          thread('topic:new', now - DAY),
          thread('topic:asks', now - 30 * DAY, { waiting: 1 }),
        ],
      },
    }
    sweep.beat()
    await new Promise((resolve) => setImmediate(resolve))
    expect(told).toEqual([
      { type: 'thread_archived', detail: { thread: 'topic:old', auto: true }, by: 'tade' },
    ])
    now += 60_000
    sweep.beat()
    await new Promise((resolve) => setImmediate(resolve))
    expect(told).toHaveLength(1)
  })
})
