import { type KeySpend, noSpend, type PlanSource } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Spend } from '../../src/wire/spend.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// Moving the strip's plan bar between the sign-ins, through the whole window.
//
// What each account has left is drawn from what its harness already holds, so
// nothing here waits on anybody: the test replaces what the workbench reads out
// of the adapters, because a real one has heard nothing until an agent has run.

describe('the window, and which plan the strip shows', () => {
  let terminal: FakeTerminal
  let client: Workbench
  const { start, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
  })

  /** Two accounts across two harnesses that can say, and one that cannot. */
  const plans = (now: number): PlanSource[] => [
    {
      harness: 'claude-code',
      account: null,
      can: 'while-working',
      pays: 'plan',
      why: 'reports it as one of its agents replies',
      said: { at: now, windows: [{ label: '5h', used: 41, resetsAt: now + 3_600_000 }] },
    },
    {
      harness: 'codex',
      account: 'work',
      can: 'while-working',
      pays: 'plan',
      why: 'says it as each turn ends',
      said: { at: now, windows: [{ label: '5h', used: 93, resetsAt: now + 3_600_000 }] },
    },
    {
      harness: 'pi',
      account: null,
      can: 'none',
      pays: 'per-token',
      why: 'prices every turn instead',
      said: null,
    },
  ]

  it('starts on the tightest and moves to the next sign-in when its name is pressed', async () => {
    terminal.columns = 150
    client.planUsage = () => plans(Date.now())
    await start()
    // The one about to stop somebody working, named because it is not the only
    // one with something to say.
    await until('the tightest plan in the strip', () =>
      screenOf(terminal.written).some((row) => row.includes('@work ⇄')),
    )
    expect(screenOf(terminal.written).at(-1)).toContain('93%')

    const name = find('@work ⇄')
    terminal.written = ''
    click(name.col, name.row)
    await until('the other sign-in', () =>
      screenOf(terminal.written).some((row) => row.includes('your own sign-in ⇄')),
    )
    expect(screenOf(terminal.written).at(-1)).toContain('41%')

    // And round again: the one that cannot say is never stopped on.
    const back = find('your own sign-in ⇄')
    terminal.written = ''
    click(back.col, back.row)
    await until('back to the tightest', () =>
      screenOf(terminal.written).some((row) => row.includes('@work ⇄')),
    )
  })
})

describe('the Spend subject', () => {
  it('plan-next rotates through a key and back to the first plan', async () => {
    const now = 1_800_000_000_000
    const hour = 3_600_000
    const source = (over: Partial<PlanSource> = {}): PlanSource => ({
      harness: 'durable',
      account: null,
      can: 'while-working',
      pays: 'plan',
      why: 'says it while one of its agents replies',
      said: {
        at: now - 5 * 60_000,
        windows: [{ label: '5h', used: 62, resetsAt: now + 2 * hour }],
      },
      ...over,
    })
    const key: KeySpend = {
      provider: 'openrouter',
      credential: { kind: 'env-key', variable: 'OPENROUTER_API_KEY' },
      today: { ...noSpend(), tokens: 100, usd: 1.24, usdExact: 1.24, hasCost: true },
      week: { ...noSpend(), usd: 3.8, usdExact: 3.8, hasCost: true },
      reportedUsd: 12.5,
      creditRemaining: 46,
      limit: 50,
      limitRemaining: 20,
      reportedAt: now,
      problem: null,
    }
    const plans = [
      source(),
      source({
        account: 'work',
        said: { at: now - 60_000, windows: [{ label: '5h', used: 91, resetsAt: now + hour }] },
      }),
    ]
    let state: AppState = {
      ...initialState(),
      planShown: { harness: 'durable', account: null },
    }
    const wire = {
      opts: { client: { planUsage: () => plans } },
      get state() {
        return state
      },
      put: (next: AppState) => {
        state = next
      },
      live: { apiKeySpend: () => [key] },
      now: () => now,
      draw: () => {},
    } as unknown as Wiring
    const next = new Spend(wire).actions()['plan-next']
    if (!next) throw new Error('plan-next is not registered')

    const seen: AppState['planShown'][] = []
    for (let at = 0; at < 3; at++) {
      await next('')
      seen.push(state.planShown)
    }
    expect(seen).toEqual([
      { harness: 'durable', account: 'work' },
      { apiKey: 'openrouter' },
      { harness: 'durable', account: null },
    ])
  })
})
