import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { draw } from '../src/view.ts'
import { SCENARIOS } from './screens/scenarios.ts'

// The account an agent runs as is said on the rule under its header, at the
// right, and pressing it opens the Account menu (`account:<task>`): which
// subscription is paying is what somebody looks for here when a plan runs low.
describe('the account on the rule under an agent’s header', () => {
  const scenario = (name: string) => {
    const one = SCENARIOS.find((s) => s.name === name)
    if (!one) throw new Error(`no scenario ${name}`)
    return draw(one.state, one.frame)
  }

  it('says the account and what is left of its plan, and is the Account menu', () => {
    const drawn = scenario('an-agent-on-an-account')
    const rows = drawn.rows.map((row) => stripTerminalSequences(row))
    const at = rows.findIndex((row) => row.includes('@personal · 62% of 5h left ▾'))
    expect(at).toBeGreaterThan(0)
    const hit = drawn.hits.find(
      (one) =>
        one.row === at && one.target.kind === 'action' && one.target.name.startsWith('account:'),
    )
    expect(hit?.target).toEqual({ kind: 'action', name: 'account:checkout/notes-design' })
  })

  it('says how old an old reading is, and that a remembered one is at most that much left', () => {
    const one = SCENARIOS.find((s) => s.name === 'an-agent-on-an-account')
    if (!one) throw new Error('no scenario an-agent-on-an-account')
    const account = {
      label: '@personal',
      left: { percent: 62, window: '5h', atMost: true as const, ago: 40 * 60_000 },
      movable: true,
    }
    const rows = draw(one.state, { ...one.frame, account }).rows.map((row) =>
      stripTerminalSequences(row),
    )
    expect(rows.some((row) => row.includes('@personal · ≤62% of 5h left · 40m ago ▾'))).toBe(true)
  })

  it('says no share at all for a plan nobody has said, never all of it left', () => {
    const one = SCENARIOS.find((s) => s.name === 'an-agent-on-an-account')
    if (!one) throw new Error('no scenario an-agent-on-an-account')
    const account = { label: '@personal', left: null, movable: true }
    const rows = draw(one.state, { ...one.frame, account }).rows.map((row) =>
      stripTerminalSequences(row),
    )
    expect(rows.some((row) => row.includes('@personal ▾'))).toBe(true)
    expect(rows.some((row) => row.includes('% of'))).toBe(false)
  })

  it('is a plain rule where nothing has said which account it is on', () => {
    const rows = scenario('an-agent-on-pi-durable').rows.map((row) => stripTerminalSequences(row))
    expect(rows.some((row) => row.includes('left ▾'))).toBe(false)
  })
})
