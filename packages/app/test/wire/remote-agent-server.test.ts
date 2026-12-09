import { describe, expect, it } from 'vitest'
import type { Machines } from '../../src/machines.ts'
import { there } from '../../src/there.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { RemoteAgents } from '../../src/wire/remote-agent.ts'

// What a linked Tade Server sends this window nothing of — its queued work's
// words, its schedules, its checks — is refused in words that say so, and no
// tool call is pressed for it: a server takes only the away view's verbs over
// tade/1, and has no link here to carry one, so "not linked right now" would
// be the wrong sentence about a server that is up.

function agents(pressed: string[]): RemoteAgents {
  return new RemoteAgents({} as Wiring, {
    reach: () => null,
    machines: () => ({ here: 'this Mac', remotes: [] }) as unknown as Machines,
    skew: () => 0,
    server: (machine) => machine === 'next',
    pressed: async (req) => {
      pressed.push(req.method)
      return 'done'
    },
  })
}

describe('a press a linked server cannot be told', () => {
  it('says what the server does not send, for queued work and a schedule, and presses nothing', async () => {
    const pressed: string[] = []
    const remote = agents(pressed)
    await expect(remote.retell(there('next', 'shop/refund'), 'refund it twice')).rejects.toThrow(
      'next: a server does not send its queued work to this window over tade/1, so nothing here can say what that would change: ask its orchestrator on its tab',
    )
    const why = await remote
      .renameSchedule(there('next', 'nightly'), 'nightly sweep')
      .catch((err: Error) => err.message)
    expect(why).toContain('does not send its schedules')
    expect(why).not.toContain('not linked right now')
    expect(pressed).toEqual([])
  })

  it('still says a machine with no link here is not linked', async () => {
    const remote = agents([])
    await expect(remote.retell(there('mac', 'shop/refund'), 'x')).rejects.toThrow(
      'mac is not linked right now',
    )
  })
})
