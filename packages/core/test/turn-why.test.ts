import { describe, expect, it } from 'vitest'
import { markOf } from '../src/mark.ts'
import { LIMITED_REASON } from '../src/state.ts'
import { PAUSED_REASON, turnWhysFrom } from '../src/turn-why.ts'

const line = (type: string, detail: Record<string, unknown> = {}) =>
  ({ type, task: 'app/a', detail }) as never
const failed = line('turn_done', { status: 'error', why: '429 rate\n limit' })

describe('why a turn ended', () => {
  it('is its error, until the next turn', () => {
    expect(turnWhysFrom([failed]).get('app/a')).toBe(
      'turn failed at its plan’s rate limit: 429 rate limit',
    )
    const other = line('turn_done', { status: 'error', why: '500 internal error' })
    expect(turnWhysFrom([other]).get('app/a')).toBe('turn failed: 500 internal error')
    expect(turnWhysFrom([failed, line('turn_started')]).size).toBe(0)
    expect(turnWhysFrom([line('turn_done', { status: 'ok' })]).size).toBe(0)
  })

  it('is nobody’s to look at where a rate limit is all it is, unless files are left', () => {
    const mark = (reason: string) =>
      markOf({ state: 'blocked', reason, lane: 'app/a/agent' } as never)
    expect(mark(`${LIMITED_REASON}: 429`)).toBe('idle')
    expect(mark(`${LIMITED_REASON}: 429, with 3 uncommitted files`)).toBe('needs-you')
    expect(mark('turn failed: 500')).toBe('needs-you')
  })

  it('is its pause, which the turn ending after it does not undo', () => {
    const lines = [line('agent_paused'), line('turn_done', { status: 'ok' })]
    expect(turnWhysFrom(lines).get('app/a')).toBe(PAUSED_REASON)
  })
})
