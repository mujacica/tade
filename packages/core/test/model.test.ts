import { describe, expect, it } from 'vitest'
import { saidBy, TaskFile, taskBudgetUsd, taskOrigin } from '../src/model.ts'

describe('who asked for a task', () => {
  it('reads back what it was written as', () => {
    for (const by of ['you', 'orchestrator', 'extension:sentry', 'schedule:deps-weekly']) {
      expect(saidBy(taskOrigin(by))).toBe(by)
    }
    expect(taskOrigin('extension:sentry')).toEqual({ kind: 'extension', name: 'sentry' })
  })

  it('takes nothing, and anything it does not know, to be you', () => {
    // Tasks made before anyone kept this were all started by a person.
    expect(taskOrigin(undefined)).toEqual({ kind: 'you', name: 'you' })
    expect(taskOrigin('extension:')).toEqual({ kind: 'you', name: 'you' })
    expect(taskOrigin('someone')).toEqual({ kind: 'you', name: 'you' })
  })
})

describe('what a task may spend', () => {
  it('is its kind’s unless its file says: a change $10, research and an investigation $1.50, an answer $0.10', () => {
    expect(taskBudgetUsd({})).toBe(10)
    expect(taskBudgetUsd({ kind: 'research' })).toBe(1.5)
    expect(taskBudgetUsd({ kind: 'investigate' })).toBe(1.5)
    expect(taskBudgetUsd({ kind: 'answer' })).toBe(0.1)
    expect(taskBudgetUsd({ kind: 'research', budget: 4 })).toBe(4)
    const file = { project: 'p', intent_spoken: 'look', created: '2026-12-13T10:00:00Z' }
    expect(TaskFile.safeParse({ ...file, budget: 0 }).success).toBe(false)
    expect(TaskFile.parse({ ...file, budget: 2.5 }).budget).toBe(2.5)
  })
})

describe('where a task’s work came from', () => {
  it('is where it was heard, else the source that made it, else nowhere', async () => {
    const { sourceOf } = await import('../src/model.ts')
    expect(sourceOf({ via: 'slack', by: 'orchestrator' })).toBe('slack')
    expect(sourceOf({ by: 'intake:github' })).toBe('github')
    expect(sourceOf({ by: 'intake:linear' })).toBe('linear')
    expect(sourceOf({ by: 'extension:sentry' })).toBe('sentry')
    expect(sourceOf({ by: 'schedule:sentry.issues' })).toBe('sentry')
    expect(sourceOf({ by: 'orchestrator' })).toBeUndefined()
    expect(sourceOf({ by: 'schedule:nightly' })).toBeUndefined()
    expect(sourceOf({ via: 'myspace' })).toBeUndefined()
    expect(sourceOf(null)).toBeUndefined()
  })
})
