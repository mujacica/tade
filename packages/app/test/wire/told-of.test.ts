import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { toldOf } from '../../src/wire/web-beat.ts'

// Whose agent was told something, as the beat folds it for the page: what lets
// Send all open a stopped one again (`reopens`). The workbench's own rule
// (`toldAnything`), so the page never offers what the act would refuse.

const line = (type: string, task: string, detail: Record<string, unknown> = {}) =>
  ({ seq: 0, ts: '2026-12-24T10:00:00Z', type, task, detail }) as unknown as TadeEvent

describe('whose agent was told something', () => {
  it('is a start that carried a prompt, or a turn — never a start that said nothing', () => {
    const told = toldOf([
      line('run_started', 'app/told', { told: true }),
      line('run_started', 'app/opened'),
      line('run_exited', 'app/opened'),
      line('turn_started', 'app/turned'),
      line('queue_started', 'app/queued'),
    ])
    expect([...told].sort()).toEqual(['app/told', 'app/turned'])
  })
})
