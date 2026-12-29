import type { SteerUnread } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { SteersUnread } from '../../src/wire/steers-unread.ts'

// The beat that tells the orchestrator of a steer still unread: each handed back by the workbench
// once, told under the task it is about, and nothing more — never said again with `now`.

describe('steers still unread', () => {
  it('are told to the orchestrator of their task, once each, as the workbench hands them back', () => {
    const told: [string, string][] = []
    let waiting: SteerUnread[] = [
      {
        task: 'tade/push' as SteerUnread['task'],
        run: 'tade/push/agent',
        at: 0,
        words: 'only run the gates in CI',
        behind: { tool: 'bash', about: 'pnpm check', since: 0 },
      },
    ]
    const beat = new SteersUnread({
      unread: () => {
        const out = waiting
        waiting = []
        return out
      },
      tell: (task, text) => told.push([task, text]),
    })
    beat.beat(6 * 60_000)
    beat.beat(7 * 60_000)
    expect(told).toHaveLength(1)
    expect(told[0]?.[0]).toBe('tade/push')
    expect(told[0]?.[1]).toContain('tade/push 6 min ago is still not read')
    expect(told[0]?.[1]).toContain('(pnpm check)')
  })
})
