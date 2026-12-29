import { ConfigSchema } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { Thinker } from '../../src/wire/context.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// `workers.swap` moves the orchestrator as it moves an agent: where the sign-in
// it runs as is not where the swaps now say (`orchestratorSignIn`), it is
// started again there once its turn is over — never in the middle of one.

type Listener = Parameters<NonNullable<Thinker['onEvent']>>[0]

/** A thinker that says it runs as `signIn`, and is busy until told otherwise. */
function thinker(signIn: string | null) {
  const listeners = new Set<Listener>()
  let busy = true
  const one: Thinker = {
    ask: async () => '',
    busy: () => busy,
    signIn: () => signIn,
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const idle = () => {
    busy = false
    for (const listener of [...listeners]) listener({ type: 'idle' })
  }
  return { one, listeners, idle }
}

const shown = (terminal: FakeTerminal) =>
  screenOf(terminal.written)
    .map((row) => row.trim())
    .join(' ')
    .replace(/\s+/g, ' ')

describe('the orchestrator under workers.swap', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: { root: string }
  const { start, beats } = windowUnderTest((wired) => {
    repo = wired.repo
    terminal = wired.terminal
    client = wired.client
  })

  it('is started again where a swap sent its sign-in, once its turn is over', async () => {
    let passes = 0
    // The pass itself is the workbench's (`swaps.test.ts`): here, a swap that
    // has already sent the orchestrator's sign-in to personal.
    Object.assign(client, {
      balanceAccounts: async () => {
        passes += 1
      },
      orchestratorSignIn: () => 'personal',
    })
    const old = thinker('work')
    const moved = thinker('personal')
    let restarts = 0
    terminal.resize(120, 40)
    const app = await start({
      // Off unless somebody turns it on: this window's person did.
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        workers: { swap: { enabled: true } },
      }),
      thinker: old.one,
      restartThinker: async () => {
        restarts += 1
        app.attachThinker(moved.one)
      },
    })
    await until('a pass', () => passes >= 1)
    // Mid-turn, through looks that each beat: it waits for the turn to end
    // rather than cutting across it.
    await beats(3)
    expect(restarts).toBe(0)
    old.idle()
    await until('it was started again', () => restarts === 1)
    await until('the strip said so', () =>
      shown(terminal).includes('the orchestrator is starting again as personal'),
    )
  })
})
