import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import { there } from '../../src/there.ts'
import type { Wiring } from '../../src/wire/context.ts'
import type { ServerPress } from '../../src/wire/server-acts.ts'
import { ServerAgents } from '../../src/wire/server-agent.ts'

// What a linked Tade Server takes past its tasks — its queued work's words,
// its schedules — is pressed as the away view's own verb (`pressOnServer`),
// and what it sends this window nothing of — an agent's thinking level or
// harness — is refused in words that say so: "not linked right now" would be
// the wrong sentence about a server that is up.

function agents() {
  const pressed: { machine: string; press: ServerPress }[] = []
  let state = initialState()
  const wire = {
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 0,
    draw: () => {},
  } as unknown as Wiring
  const subject = new ServerAgents(wire, {
    machines: () => ({ here: 'this Mac', remotes: [] }),
    serverScreen: () => null,
    serverAct: async () => 'done',
    serverPress: async (machine, press) => {
      pressed.push({ machine, press })
      return 'pressed'
    },
    serverNote: async () => 'noted',
    serverTerminal: () => null,
  })
  return { subject, pressed, state: () => state }
}

describe('a press a linked server takes past its tasks', () => {
  it('tells queued work there what to do, and renames a schedule there, as its own verbs', async () => {
    const { subject, pressed } = agents()
    expect(await subject.retell(there('next', 'shop/refund'), 'refund it twice')).toBe('pressed')
    expect(await subject.renameSchedule(there('next', 'nightly'), 'nightly sweep')).toBe('pressed')
    expect(pressed).toEqual([
      { machine: 'next', press: { kind: 'retell', task: 'shop/refund', words: 'refund it twice' } },
      {
        machine: 'next',
        press: { kind: 'schedule', schedule: 'nightly', change: 'rename', name: 'nightly sweep' },
      },
    ])
  })

  it('says what the server does not send, never that it is not linked', async () => {
    const { subject, pressed, state } = agents()
    await subject.pressThere(there('next', 'shop/refund'), 'worker/thinking')
    const said = JSON.stringify(state())
    expect(said).toContain('thinking levels')
    expect(said).not.toContain('not linked right now')
    expect(pressed).toEqual([])
  })
})
