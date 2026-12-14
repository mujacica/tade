import type { TadeEvent } from '@tade/core/events'
import { describe, expect, it } from 'vitest'
import { type DoneLine, seenIn } from '../src/desk-tasks.ts'
import { readingOf } from '../src/link.ts'

// What a user may see of the streams and the desk's history is held to their
// grants (`mayRead`): a project they are not granted is not shown to them.

const line = (task: string | null, type = 'task_progress', detail = {}): TadeEvent =>
  ({
    seq: 1,
    ts: '2026-12-14T00:00:00Z',
    type,
    urgency: 'info',
    task,
    lane: null,
    run: null,
    detail,
  }) as unknown as TadeEvent
const sees = (project: string) => project === 'web'

describe('a stream read for a user with grants', () => {
  it('carries only the tasks of the projects they may see', () => {
    const tasks = readingOf({ kind: 'tasks' }, 'u_2', sees)
    if (typeof tasks === 'string') throw new Error(tasks)
    expect(tasks.keep(line('web/login'))).toBe(true)
    expect(tasks.keep(line('pay/refunds'))).toBe(false)

    const usage = readingOf({ kind: 'usage' }, 'u_2', sees)
    if (typeof usage === 'string') throw new Error(usage)
    expect(usage.keep(line('pay/refunds', 'usage'))).toBe(false)
    expect(usage.keep(line('web/login', 'usage'))).toBe(true)
  })

  it('refuses a task, or its conversation, in a project they are not granted', () => {
    expect(readingOf({ kind: 'task', task: 'pay/refunds' }, 'u_2', sees)).toMatch(/not granted/)
    expect(
      readingOf({ kind: 'conversation', conversation: 'thread:pay/refunds' }, 'u_2', sees),
    ).toMatch(/not granted/)
    expect(
      readingOf({ kind: 'conversation', conversation: 'agent:pay/refunds' }, 'u_2', sees),
    ).toMatch(/not granted/)
    expect(typeof readingOf({ kind: 'task', task: 'web/login' }, 'u_2', sees)).toBe('object')
  })

  it('stops an open stream once the grant is taken away', () => {
    let granted = true
    const task = readingOf({ kind: 'task', task: 'pay/refunds' }, 'u_2', () => granted)
    if (typeof task === 'string') throw new Error(task)
    expect(task.keep(line('pay/refunds'))).toBe(true)
    granted = false
    expect(task.keep(line('pay/refunds'))).toBe(false)
  })

  it('lists only the conversations of projects they may see, and their own orchestrator', () => {
    const all = readingOf({ kind: 'conversations' }, 'u_2', sees)
    if (typeof all === 'string') throw new Error(all)
    const said = (conversation: string) => line(null, 'said', { conversation })
    expect(all.keep(said('thread:web/login'))).toBe(true)
    expect(all.keep(said('thread:pay/refunds'))).toBe(false)
    expect(all.keep(said('agent:pay/refunds'))).toBe(false)
    expect(all.keep(said('orchestrator:u_2'))).toBe(true)
    expect(all.keep(said('orchestrator:u_3'))).toBe(false)
  })
})

describe('the desk’s history for a user with grants', () => {
  it('lists only the finished tasks of the projects they may see', () => {
    const done = (task: string | null): DoneLine => ({ task, ts: '2026-12-14', detail: {} })
    const lines = [done('web/login'), done('pay/refunds'), done(null), done('nothing')]
    expect(seenIn(lines, sees).map((one) => one.task)).toEqual(['web/login'])
    expect(seenIn(lines, () => true).map((one) => one.task)).toEqual(['web/login', 'pay/refunds'])
  })
})
